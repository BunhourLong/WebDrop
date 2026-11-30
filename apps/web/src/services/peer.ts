/**
 * Web implementation of the Peer contract, on the browser's built-in
 * RTCPeerConnection (no dependency). The offerer opens the one ordered data
 * channel; the answerer receives it through `datachannel`.
 */
import {
  getSelectedConnectionPath,
  LOW_WATER,
  type CreatePeer,
} from '@webdrop/client';
import type { SessionDescription } from '@webdrop/shared';
import { environment } from '../environment';

const toDescription = (d: RTCSessionDescriptionInit): SessionDescription => ({
  type: d.type,
  sdp: d.sdp ?? '',
});

export const createPeer: CreatePeer = ({
  peerId,
  iceServers,
  getTurnIceServers,
  handlers,
}) => {
  const stunServers = iceServers.map(urls => ({ urls }));
  const config: RTCConfiguration = {
    iceServers: stunServers,
    iceTransportPolicy: environment.FORCE_TURN_RELAY ? 'relay' : 'all',
  };
  const pc = new RTCPeerConnection(config);
  let channel: RTCDataChannel | undefined;

  async function configureTurn() {
    if (!getTurnIceServers) return;
    const turn = await getTurnIceServers();
    if (pc.signalingState === 'closed') throw new Error('Peer closed');
    if (turn.length === 0) return;
    try {
      pc.setConfiguration({ ...config, iceServers: [...stunServers, ...turn] });
    } catch {
      // The peer keeps its original ICE configuration if the update is rejected.
    }
  }

  const wire = (c: RTCDataChannel) => {
    channel = c;
    c.binaryType = 'arraybuffer';
    c.bufferedAmountLowThreshold = LOW_WATER;
    c.onopen = () => {
      if (handlers.onConnectionPath) {
        void getSelectedConnectionPath(() => pc.getStats()).then(
          handlers.onConnectionPath,
        );
      }
      handlers.onOpen?.();
    };
    c.onclose = () => handlers.onClose?.();
    c.onmessage = e => handlers.onData?.(e.data);
  };

  pc.ondatachannel = e => wire(e.channel);
  pc.onconnectionstatechange = () =>
    handlers.onConnectionStateChange?.(pc.connectionState);
  pc.onicecandidate = ({ candidate: c }) => {
    // null = gathering finished; nothing to relay.
    if (c)
      handlers.onIceCandidate?.({
        candidate: c.candidate,
        sdpMid: c.sdpMid,
        sdpMLineIndex: c.sdpMLineIndex,
        usernameFragment: c.usernameFragment,
      });
  };

  return {
    peerId,
    get state() {
      return pc.connectionState;
    },
    async createOffer() {
      await configureTurn();
      wire(pc.createDataChannel('webdrop'));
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
        throw new Error('services/peer: data channel not open');
      }
      channel.send(chunk);
    },
    get bufferedAmount() {
      return channel?.bufferedAmount ?? 0;
    },
    drained() {
      return new Promise(resolve =>
        channel
          ? channel.addEventListener('bufferedamountlow', () => resolve(), {
              once: true,
            })
          : resolve(),
      );
    },
    close() {
      channel?.close();
      pc.close();
    },
  };
};
