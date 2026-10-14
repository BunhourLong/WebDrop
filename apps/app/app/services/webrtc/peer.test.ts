import { LOW_WATER } from '@webdrop/client';
import { createPeer } from './peer';

// jest has no native WebRTC: a fake with just what peer.ts touches.
class MockChannel {
  binaryType = 'text';
  readyState = 'connecting';
  bufferedAmount = 0; // react-native-webrtc: only native events change it
  bufferedAmountLowThreshold = 0;
  sent: ArrayBuffer[] = [];
  onopen?: () => void;
  onmessage?: (e: { data: ArrayBuffer }) => void;
  onbufferedamountlow?: () => void;
  send(chunk: ArrayBuffer) {
    this.sent.push(chunk);
  }
  close() {}
}

class MockPC {
  static last: MockPC;
  channel = new MockChannel();
  connectionState = 'new';
  ondatachannel?: (e: { channel: MockChannel }) => void;
  onicecandidate?: (e: { candidate: object | null }) => void;
  constructor(public config: object) {
    MockPC.last = this;
  }
  createDataChannel() {
    return this.channel;
  }
  async createOffer() {
    return { type: 'offer', sdp: 'v=0' };
  }
  async setLocalDescription() {}
}

jest.mock('react-native-webrtc', () => ({
  RTCPeerConnection: jest.fn((config: object) => new MockPC(config)),
}));

test('offerer opens an arraybuffer channel; data, ICE and send are wired', async () => {
  const onData = jest.fn();
  const onIceCandidate = jest.fn();
  const peer = createPeer({
    peerId: 'b',
    iceServers: ['stun:x'],
    handlers: { onData, onIceCandidate },
  });
  const pc = MockPC.last;
  expect(pc.config).toEqual({ iceServers: [{ urls: 'stun:x' }] });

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
  const onOpen = jest.fn();
  createPeer({ peerId: 'a', iceServers: [], handlers: { onOpen } });
  const channel = new MockChannel();
  MockPC.last.ondatachannel?.({ channel });
  expect(channel.binaryType).toBe('arraybuffer');
  channel.onopen?.();
  expect(onOpen).toHaveBeenCalled();
});

test('back-pressure counts sent bytes until the native side reports low', async () => {
  const peer = createPeer({ peerId: 'b', iceServers: [], handlers: {} });
  await peer.createOffer();
  const { channel } = MockPC.last;
  channel.readyState = 'open';
  expect(channel.bufferedAmountLowThreshold).toBe(LOW_WATER);

  // Native hasn't reported yet, so channel.bufferedAmount is still 0.
  peer.send(new ArrayBuffer(600_000));
  peer.send(new ArrayBuffer(600_000));
  expect(peer.bufferedAmount).toBe(1_200_000);

  let drained = false;
  const waiting = peer.drained().then(() => (drained = true));
  await Promise.resolve();
  expect(drained).toBe(false);

  channel.onbufferedamountlow?.();
  await waiting;
  expect(drained).toBe(true);
  expect(peer.bufferedAmount).toBe(0);
});
