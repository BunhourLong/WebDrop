/**
 * Web implementation of the Peer contract, on the browser's built-in
 * RTCPeerConnection (no dependency). The offerer opens the one ordered data
 * channel; the answerer receives it through `datachannel`.
 */
import type { CreatePeer } from '@webdrop/client';
import type { SessionDescription } from '@webdrop/shared';

const toDescription = (d: RTCSessionDescriptionInit): SessionDescription => ({
  type: d.type,
  sdp: d.sdp ?? '',
});

export const createPeer: CreatePeer = ({ peerId, iceServers, handlers }) => {
  const pc = new RTCPeerConnection({
    iceServers: iceServers.map(urls => ({ urls })),
  });
  let channel: RTCDataChannel | undefined;

  const wire = (c: RTCDataChannel) => {
    channel = c;
    c.binaryType = 'arraybuffer';
    c.onopen = () => handlers.onOpen?.();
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
      wire(pc.createDataChannel('webdrop'));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      return toDescription(offer);
    },
    async createAnswer(offer) {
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
    close() {
      channel?.close();
      pc.close();
    },
  };
};
