/**
 * Android + iOS implementation of the Peer contract, on react-native-webrtc.
 * Same shape as the web one: the offerer opens the one ordered data channel;
 * the answerer receives it through `datachannel`.
 */
import { RTCPeerConnection } from 'react-native-webrtc';
import {
  getSelectedConnectionPath,
  LOW_WATER,
  type CreatePeer,
} from '@webdrop/client';
import type { IceCandidate, SessionDescription } from '@webdrop/shared';
import { environment } from '@environments/environment';

type Channel = ReturnType<RTCPeerConnection['createDataChannel']>;

const toDescription = (d: {
  type: SessionDescription['type'];
  sdp?: string;
}): SessionDescription => ({ type: d.type, sdp: d.sdp ?? '' });

export const createPeer: CreatePeer = ({
  peerId,
  iceServers,
  getTurnIceServers,
  handlers,
}) => {
  const forceRelay = __DEV__ && environment.FORCE_TURN_RELAY;
  const config = {
    iceServers: iceServers.map(urls => ({ urls })),
    iceTransportPolicy: forceRelay ? 'relay' : 'all',
  } as const;
  const pc = new RTCPeerConnection(config);
  let channel: Channel | undefined;
  // react-native-webrtc updates channel.bufferedAmount only from async native
  // events, so a synchronous send loop would read a stale 0. Count what we
  // send until the native side reports the buffer low again.
  let queued = 0;
  let onLow: (() => void) | undefined; // the sender waiting in drained()

  async function configureTurn() {
    if (!getTurnIceServers) return;
    const turn = await getTurnIceServers();
    if (pc.signalingState === 'closed') throw new Error('Peer closed');
    if (turn.length === 0) return;
    try {
      pc.setConfiguration({
        ...config,
        iceServers: [...config.iceServers, ...turn],
      });
    } catch {
      // The peer keeps its original ICE configuration if the update is rejected.
      // shortcut: react-native-webrtc applies the list later on the native
      // side and drops its errors, so only a JS-side throw lands here; look
      // at the native call if a device never gets a relay candidate.
    }
  }

  const wire = (c: Channel) => {
    channel = c;
    c.binaryType = 'arraybuffer';
    c.bufferedAmountLowThreshold = LOW_WATER;
    c.onopen = () => {
      if (handlers.onConnectionPath) {
        getSelectedConnectionPath(() => pc.getStats()).then(
          handlers.onConnectionPath,
        );
      }
      handlers.onOpen?.();
    };
    c.onclose = () => handlers.onClose?.();
    c.onmessage = (e: { data: ArrayBuffer }) => handlers.onData?.(e.data);
    c.onbufferedamountlow = () => {
      queued = 0;
      onLow?.();
      onLow = undefined;
    };
  };

  pc.ondatachannel = (e: { channel: Channel }) => wire(e.channel);
  pc.onconnectionstatechange = () =>
    handlers.onConnectionStateChange?.(pc.connectionState);
  pc.onicecandidate = ({
    candidate: c,
  }: {
    candidate: IceCandidate | null;
  }) => {
    // null = gathering finished; nothing to relay.
    if (c)
      handlers.onIceCandidate?.({
        candidate: c.candidate,
        sdpMid: c.sdpMid,
        sdpMLineIndex: c.sdpMLineIndex,
      });
  };

  return {
    peerId,
    get state() {
      return pc.connectionState;
    },
    async createOffer() {
      await configureTurn();
      // Explicit config: react-native-webrtc on iOS converts undefined to nil,
      // which zero-initializes DataChannelInit (ordered = false).
      wire(pc.createDataChannel('webdrop', { ordered: true }));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      return toDescription(offer);
    },
    async createAnswer(offer) {
      await configureTurn();
      await pc.setRemoteDescription(offer);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      return toDescription(answer);
    },
    async setRemoteDescription(description) {
      await pc.setRemoteDescription(description);
    },
    async addIceCandidate(candidate) {
      await pc.addIceCandidate(candidate);
    },
    send(chunk) {
      if (channel?.readyState !== 'open') {
        throw new Error('services/webrtc: data channel not open');
      }
      channel.send(chunk);
      queued += chunk.byteLength;
    },
    get bufferedAmount() {
      return Math.max(channel?.bufferedAmount ?? 0, queued);
    },
    drained() {
      return new Promise(resolve => (channel ? (onLow = resolve) : resolve()));
    },
    close() {
      channel?.close();
      pc.close();
    },
  };
};
