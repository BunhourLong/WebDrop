import { LOW_WATER } from '@webdrop/client';
import { environment } from '@environments/environment';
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
  signalingState = 'stable';
  setConfiguration = jest.fn();
  setRemoteDescription = jest.fn(async () => {});
  getStats = jest.fn(async () => new Map<string, object>());
  ondatachannel?: (e: { channel: MockChannel }) => void;
  onicecandidate?: (e: { candidate: object | null }) => void;
  constructor(public config: object) {
    MockPC.last = this;
  }
  createDataChannel = jest.fn(() => this.channel);
  async createOffer() {
    return { type: 'offer', sdp: 'v=0' };
  }
  async createAnswer() {
    return { type: 'answer', sdp: 'v=0' };
  }
  async setLocalDescription() {}
  close() {
    this.signalingState = 'closed';
  }
}

jest.mock('react-native-webrtc', () => ({
  RTCPeerConnection: jest.fn((config: object) => new MockPC(config)),
}));

afterEach(() => jest.restoreAllMocks());

test('offerer opens an arraybuffer channel; data, ICE and send are wired', async () => {
  const onData = jest.fn();
  const onIceCandidate = jest.fn();
  const peer = createPeer({
    peerId: 'b',
    iceServers: ['stun:x'],
    handlers: { onData, onIceCandidate },
  });
  const pc = MockPC.last;
  expect(pc.config).toEqual({
    iceServers: [{ urls: 'stun:x' }],
    iceTransportPolicy: 'all',
  });

  expect(await peer.createOffer()).toEqual({ type: 'offer', sdp: 'v=0' });
  expect(pc.createDataChannel).toHaveBeenCalledWith('webdrop', {
    ordered: true,
  });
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

test('configures temporary TURN servers before gathering ICE on either side', async () => {
  const turn = {
    urls: ['turn:relay.test'],
    username: 'temporary',
    credential: 'token',
  };
  const options = {
    peerId: 'a',
    iceServers: ['stun:x'],
    getTurnIceServers: async () => [turn],
    handlers: {},
  };

  const sender = createPeer(options);
  const senderPc = MockPC.last;
  const createOffer = jest.spyOn(senderPc, 'createOffer');
  const offer = await sender.createOffer();
  expect(senderPc.setConfiguration).toHaveBeenCalledWith({
    iceServers: [{ urls: 'stun:x' }, turn],
    iceTransportPolicy: 'all',
  });
  expect(senderPc.setConfiguration.mock.invocationCallOrder[0]).toBeLessThan(
    createOffer.mock.invocationCallOrder[0],
  );

  const receiver = createPeer(options);
  const receiverPc = MockPC.last;
  await receiver.createAnswer(offer);
  expect(receiverPc.setConfiguration).toHaveBeenCalledWith({
    iceServers: [{ urls: 'stun:x' }, turn],
    iceTransportPolicy: 'all',
  });
  expect(receiverPc.setConfiguration.mock.invocationCallOrder[0]).toBeLessThan(
    receiverPc.setRemoteDescription.mock.invocationCallOrder[0],
  );
});

test('keeps the original ICE configuration when credentials are unavailable', async () => {
  const peer = createPeer({
    peerId: 'a',
    iceServers: ['stun:x'],
    getTurnIceServers: async () => [],
    handlers: {},
  });
  await expect(peer.createOffer()).resolves.toEqual({
    type: 'offer',
    sdp: 'v=0',
  });
  expect(MockPC.last.setConfiguration).not.toHaveBeenCalled();
});

test('rejects an offer if the peer closes while waiting for TURN', async () => {
  const peer = createPeer({
    peerId: 'a',
    iceServers: ['stun:x'],
    getTurnIceServers: async () => [{ urls: ['turn:relay.test'] }],
    handlers: {},
  });

  const offer = peer.createOffer();
  peer.close();

  await expect(offer).rejects.toThrow('Peer closed');
  expect(MockPC.last.setConfiguration).not.toHaveBeenCalled();
});

test.each(['offer', 'answer'])(
  'creates an %s when the TURN configuration is rejected',
  async type => {
    const peer = createPeer({
      peerId: 'a',
      iceServers: ['stun:x'],
      getTurnIceServers: async () => [{ urls: ['turn:'] }],
      handlers: {},
    });
    const pc = MockPC.last;
    pc.setConfiguration.mockImplementation(() => {
      throw new Error('Invalid ICE server URL');
    });

    const result =
      type === 'offer'
        ? peer.createOffer()
        : peer.createAnswer({ type: 'offer', sdp: 'v=0' });
    await expect(result).resolves.toEqual({ type, sdp: 'v=0' });
    expect(pc.setConfiguration).toHaveBeenCalledTimes(1);
    expect(pc.config).toMatchObject({ iceServers: [{ urls: 'stun:x' }] });
  },
);

test('forces relay ICE policy in debug builds when FORCE_TURN_RELAY is enabled', () => {
  jest.replaceProperty(
    environment as { FORCE_TURN_RELAY: boolean },
    'FORCE_TURN_RELAY',
    true,
  );
  createPeer({ peerId: 'a', iceServers: ['stun:x'], handlers: {} });
  expect(MockPC.last.config).toEqual({
    iceServers: [{ urls: 'stun:x' }],
    iceTransportPolicy: 'relay',
  });
});

test('reports the selected ICE route when the data channel opens', async () => {
  let pathReported!: (path: string) => void;
  const path = new Promise<string>(resolve => {
    pathReported = resolve;
  });
  createPeer({
    peerId: 'a',
    iceServers: [],
    handlers: { onConnectionPath: pathReported },
  });
  const pc = MockPC.last;
  pc.getStats.mockResolvedValue(
    new Map<string, object>([
      ['transport', { type: 'transport', selectedCandidatePairId: 'selected' }],
      ['selected', { localCandidateId: 'a', remoteCandidateId: 'b' }],
      ['a', { candidateType: 'relay' }],
      ['b', { candidateType: 'host' }],
    ]),
  );

  pc.ondatachannel?.({ channel: pc.channel });
  pc.channel.onopen?.();
  await expect(path).resolves.toBe('relay');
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
