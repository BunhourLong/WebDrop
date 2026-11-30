import { afterEach, expect, test, vi } from 'vitest';
import { LOW_WATER } from '@webdrop/client';
import { createPeer } from './peer';

// jsdom has no WebRTC: a fake with just what peer.ts touches.
class FakeChannel {
  binaryType = 'blob';
  readyState = 'connecting';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  sent: ArrayBuffer[] = [];
  low = new EventTarget();
  addEventListener(type: string, listener: () => void, options: object) {
    this.low.addEventListener(type, listener, options);
  }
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
  signalingState = 'stable';
  ondatachannel?: (e: { channel: FakeChannel }) => void;
  onicecandidate?: (e: { candidate: object | null }) => void;
  setConfiguration = vi.fn();
  setRemoteDescription = vi.fn(async () => {});
  getStats = vi.fn(async () => new Map<string, object>());
  constructor(public config: RTCConfiguration) {
    FakePC.last = this;
  }
  createDataChannel() {
    return this.channel;
  }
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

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

test('applies temporary TURN credentials before the offer and reports the selected path', async () => {
  vi.stubGlobal('RTCPeerConnection', FakePC);
  const onConnectionPath = vi.fn();
  const turn = {
    urls: ['turn:relay.test'],
    username: 'temporary',
    credential: 'token',
  };
  const peer = createPeer({
    peerId: 'a',
    iceServers: ['stun:x'],
    getTurnIceServers: async () => [turn],
    handlers: { onConnectionPath },
  });
  const pc = FakePC.last;
  const createOffer = vi.spyOn(pc, 'createOffer');

  await peer.createOffer();
  expect(pc.setConfiguration).toHaveBeenCalledWith({
    iceServers: [{ urls: 'stun:x' }, turn],
    iceTransportPolicy: 'all',
  });
  expect(pc.setConfiguration).toHaveBeenCalledBefore(createOffer);

  pc.getStats.mockResolvedValue(
    new Map<string, object>([
      ['transport', { type: 'transport', selectedCandidatePairId: 'pair' }],
      ['pair', { localCandidateId: 'local', remoteCandidateId: 'remote' }],
      ['local', { candidateType: 'host' }],
      ['remote', { candidateType: 'relay' }],
      ['unused', { candidateType: 'host' }],
    ]),
  );
  pc.channel.onopen?.();
  await vi.waitFor(() =>
    expect(onConnectionPath).toHaveBeenCalledWith('relay'),
  );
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

test('applies temporary TURN credentials before answering an offer', async () => {
  vi.stubGlobal('RTCPeerConnection', FakePC);
  const turn = {
    urls: ['turn:relay.test'],
    username: 'temporary',
    credential: 'token',
  };
  const peer = createPeer({
    peerId: 'a',
    iceServers: ['stun:x'],
    getTurnIceServers: async () => [turn],
    handlers: {},
  });
  const pc = FakePC.last;

  await expect(
    peer.createAnswer({ type: 'offer', sdp: 'v=0' }),
  ).resolves.toEqual({
    type: 'answer',
    sdp: 'v=0',
  });
  expect(pc.setConfiguration).toHaveBeenCalledWith({
    iceServers: [{ urls: 'stun:x' }, turn],
    iceTransportPolicy: 'all',
  });
  expect(pc.setConfiguration).toHaveBeenCalledBefore(pc.setRemoteDescription);
});

test('rejects an offer if the peer closes while waiting for TURN', async () => {
  vi.stubGlobal('RTCPeerConnection', FakePC);
  const peer = createPeer({
    peerId: 'a',
    iceServers: ['stun:x'],
    getTurnIceServers: async () => [{ urls: ['turn:relay.test'] }],
    handlers: {},
  });

  const offer = peer.createOffer();
  peer.close();

  await expect(offer).rejects.toThrow('Peer closed');
  expect(FakePC.last.setConfiguration).not.toHaveBeenCalled();
});

test('forces relay ICE policy when VITE_FORCE_TURN_RELAY is enabled', async () => {
  vi.stubGlobal('RTCPeerConnection', FakePC);
  vi.stubEnv('VITE_FORCE_TURN_RELAY', 'true');
  vi.resetModules();
  const { createPeer: createRelayPeer } = await import('./peer');

  createRelayPeer({ peerId: 'a', iceServers: ['stun:x'], handlers: {} });

  expect(FakePC.last.config.iceTransportPolicy).toBe('relay');
});

test.each(['offer', 'answer'])(
  'creates an %s when the TURN configuration is rejected',
  async type => {
    vi.stubGlobal('RTCPeerConnection', FakePC);
    const peer = createPeer({
      peerId: 'a',
      iceServers: ['stun:x'],
      getTurnIceServers: async () => [{ urls: ['turn:'] }],
      handlers: {},
    });
    const pc = FakePC.last;
    pc.setConfiguration.mockImplementation(() => {
      throw new Error('Invalid ICE server URL');
    });

    const result =
      type === 'offer'
        ? peer.createOffer()
        : peer.createAnswer({ type: 'offer', sdp: 'v=0' });
    await expect(result).resolves.toEqual({ type, sdp: 'v=0' });
    expect(pc.setConfiguration).toHaveBeenCalledTimes(1);
    expect(pc.config.iceServers).toEqual([{ urls: 'stun:x' }]);
  },
);

test('back-pressure: bufferedAmount, and drained() waits for bufferedamountlow', async () => {
  vi.stubGlobal('RTCPeerConnection', FakePC);
  const peer = createPeer({ peerId: 'b', iceServers: [], handlers: {} });
  await peer.createOffer();
  const { channel } = FakePC.last;
  expect(channel.bufferedAmountLowThreshold).toBe(LOW_WATER);

  channel.bufferedAmount = 2_000_000;
  expect(peer.bufferedAmount).toBe(2_000_000);

  let drained = false;
  const waiting = peer.drained().then(() => (drained = true));
  await Promise.resolve();
  expect(drained).toBe(false);
  channel.low.dispatchEvent(new Event('bufferedamountlow'));
  await waiting;
  expect(drained).toBe(true);
});
