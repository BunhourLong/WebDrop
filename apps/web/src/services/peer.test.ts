import { afterEach, expect, test, vi } from 'vitest';
import { createPeer } from './peer';

// jsdom has no WebRTC: a fake with just what peer.ts touches.
class FakeChannel {
  binaryType = 'blob';
  readyState = 'connecting';
  sent: ArrayBuffer[] = [];
  onopen?: () => void;
  onmessage?: (e: { data: ArrayBuffer }) => void;
  send(chunk: ArrayBuffer) {
    this.sent.push(chunk);
  }
  close() {}
}

class FakePC {
  static last: FakePC;
  channel = new FakeChannel();
  connectionState = 'new';
  ondatachannel?: (e: { channel: FakeChannel }) => void;
  onicecandidate?: (e: { candidate: object | null }) => void;
  constructor(public config: RTCConfiguration) {
    FakePC.last = this;
  }
  createDataChannel() {
    return this.channel;
  }
  async createOffer() {
    return { type: 'offer', sdp: 'v=0' };
  }
  async setLocalDescription() {}
}

afterEach(() => vi.unstubAllGlobals());

test('offerer opens an arraybuffer channel; data, ICE and send are wired', async () => {
  vi.stubGlobal('RTCPeerConnection', FakePC);
  const onData = vi.fn();
  const onIceCandidate = vi.fn();
  const peer = createPeer({
    peerId: 'b',
    iceServers: ['stun:x'],
    handlers: { onData, onIceCandidate },
  });
  const pc = FakePC.last;
  expect(pc.config.iceServers).toEqual([{ urls: 'stun:x' }]);

  expect(await peer.createOffer()).toEqual({ type: 'offer', sdp: 'v=0' });
  expect(pc.channel.binaryType).toBe('arraybuffer');

  const chunk = new ArrayBuffer(4);
  expect(() => peer.send(chunk)).toThrow('not open');
  pc.channel.readyState = 'open';
  peer.send(chunk);
  expect(pc.channel.sent).toEqual([chunk]);

  pc.channel.onmessage?.({ data: chunk });
  expect(onData).toHaveBeenCalledWith(chunk);

  pc.onicecandidate?.({ candidate: null });
  pc.onicecandidate?.({
    candidate: { candidate: 'c', sdpMid: '0', sdpMLineIndex: 0 },
  });
  expect(onIceCandidate).toHaveBeenCalledTimes(1);
  expect(onIceCandidate.mock.calls[0][0]).toMatchObject({ candidate: 'c' });
});

test('answerer takes the channel the offerer opened', () => {
  vi.stubGlobal('RTCPeerConnection', FakePC);
  const onOpen = vi.fn();
  createPeer({ peerId: 'a', iceServers: [], handlers: { onOpen } });
  const channel = new FakeChannel();
  FakePC.last.ondatachannel?.({ channel });
  expect(channel.binaryType).toBe('arraybuffer');
  channel.onopen?.();
  expect(onOpen).toHaveBeenCalled();
});
