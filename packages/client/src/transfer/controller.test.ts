import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IceCandidate, SessionDescription } from '@webdrop/shared';
import { MAX_FILES_PER_OFFER } from '@webdrop/shared/firestore';
import type {
  CreatePeer,
  Peer,
  PeerConnectionState,
  PeerOptions,
} from '../peer';
import { type SignallingClient, TURN_TIMEOUT_MS } from '../signaling.client';
import { CHUNK_SIZE, decodeFrame } from './chunker';
import {
  DISCONNECT_GRACE_MS,
  type IncomingTransfer,
  OFFER_TTL_MS,
  OPEN_TIMEOUT_MS,
  RESUME_TTL_MS,
  onIncomingTransfer,
  sendFiles,
} from './controller';

/** Two signalling clients ('A', 'B') joined through a fake relay. */
function relay() {
  const listeners = { A: new Map(), B: new Map() } as Record<
    string,
    Map<string, Set<(p: unknown) => void>>
  >;
  // Each client's socket id; a reconnect gives it a new one.
  const ids: Record<'A' | 'B', string> = { A: 'A', B: 'B' };
  const client = (self: 'A' | 'B') => {
    const deliver =
      (event: string) =>
      async ({ to, ...rest }: { to: string }) => {
        const target = ids.A === to ? 'A' : ids.B === to ? 'B' : undefined;
        if (!target) throw new Error('PEER_NOT_FOUND');
        for (const fn of listeners[target].get(event) ?? []) {
          fn({ ...rest, from: ids[self] });
        }
      };
    return {
      socket: {
        on: (e: string, fn: (p: unknown) => void) =>
          listeners[self].set(e, (listeners[self].get(e) ?? new Set()).add(fn)),
        off: (e: string, fn: (p: unknown) => void) =>
          listeners[self].get(e)?.delete(fn),
      },
      sendOffer: deliver('signal:offer'),
      sendAnswer: deliver('signal:answer'),
      sendIceCandidate: deliver('signal:ice-candidate'),
      getTurnIceServers: async () => [],
    } as unknown as SignallingClient;
  };
  const listening = () =>
    [...listeners.A.values(), ...listeners.B.values()].reduce(
      (n, s) => n + s.size,
      0,
    );
  /** A server push to one client, e.g. `room:peers`. */
  const push = (self: 'A' | 'B', event: string, payload: unknown) =>
    listeners[self].get(event)?.forEach(fn => fn(payload));
  const reconnect = (self: 'A' | 'B', id: string) => (ids[self] = id);
  return { A: client('A'), B: client('B'), listening, push, reconnect };
}

/**
 * Fake peers that connect once each side has added a remote candidate. Like
 * real WebRTC, a candidate is gathered during setLocalDescription and adding
 * one before the remote description throws, and a message still buffered
 * (`bufferedAmount`) when either end closes is lost.
 */
function network() {
  const peers: FakePeer[] = [];
  const ice = { added: 0, rejected: 0 };
  /** What the wire does to each message on the way. */
  const wire = { tamper: (data: ArrayBuffer) => data };
  class FakePeer implements Peer {
    state: PeerConnectionState = 'new';
    bufferedAmount = 0; // bytes sent, not yet delivered
    remote = false;
    candidates = 0;
    closed = false;
    other?: FakePeer;
    constructor(
      readonly peerId: string,
      readonly handlers: PeerOptions['handlers'],
      readonly turn?: PeerOptions['getTurnIceServers'],
    ) {
      peers.push(this);
    }
    private setLocal(type: SessionDescription['type']) {
      this.handlers.onIceCandidate?.({ candidate: `c-${type}` });
      return { type, sdp: type };
    }
    private maybeOpen() {
      const [a, b] = peers.filter(p => p.candidates && !p.other && !p.closed);
      if (a && b) {
        a.other = b;
        b.other = a;
        queueMicrotask(() => {
          a.handlers.onOpen?.();
          b.handlers.onOpen?.();
        });
      }
    }
    // Like both apps' peers: TURN servers are asked for before each description.
    async createOffer() {
      await this.turn?.();
      return this.setLocal('offer');
    }
    async createAnswer() {
      await this.turn?.();
      this.remote = true;
      return this.setLocal('answer');
    }
    async setRemoteDescription() {
      this.remote = true;
    }
    async addIceCandidate(_: IceCandidate) {
      if (!this.remote) {
        ice.rejected++;
        throw new Error('no remote description');
      }
      ice.added++;
      this.candidates++;
      this.maybeOpen();
    }
    send(data: ArrayBuffer) {
      if (this.closed || !this.other) throw new Error('data channel not open');
      const other = this.other;
      this.bufferedAmount += data.byteLength;
      queueMicrotask(() => {
        this.bufferedAmount -= data.byteLength;
        if (this.closed || other.closed) return; // lost on the way
        other.handlers.onData?.(wire.tamper(data));
      });
    }
    /** The peer reports a connection-state change, as the real peers do. */
    setConnection(state: PeerConnectionState) {
      this.state = state;
      this.handlers.onConnectionStateChange?.(state);
    }
    /** Only this end notices the channel is gone (yet). */
    closeHere() {
      this.closed = true;
      this.handlers.onClose?.();
    }
    /** The network goes: both ends see the channel close. */
    cut() {
      this.closed = this.other!.closed = true;
      this.handlers.onClose?.();
      this.other!.handlers.onClose?.();
    }
    async drained() {}
    close() {
      if (this.closed) return;
      this.closed = true;
      this.other?.handlers.onClose?.();
    }
  }
  const createPeer: CreatePeer = ({ peerId, handlers, getTurnIceServers }) =>
    new FakePeer(peerId, handlers, getTurnIceServers);
  return { peers, ice, createPeer, wire };
}

const file = (n: number) => ({
  name: 'photo.jpg',
  mime: 'image/jpeg',
  data: Uint8Array.from({ length: n }, (_, i) => i % 251).buffer,
});
const settle = () => new Promise(r => setTimeout(r, 0));
/** toEqual on a 3 MB Uint8Array walks it element by element: seconds on CI. */
const sameBytes = (a: ArrayBuffer, b: ArrayBuffer) => {
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

describe('sendFiles / onIncomingTransfer', () => {
  it('passes the signalling client TURN credential request to the sending peer', async () => {
    const { A } = relay();
    const iceServers = [{ urls: ['turn:relay.test'] }];
    const getTurnIceServers = vi
      .spyOn(A, 'getTurnIceServers')
      .mockResolvedValue(iceServers);
    const createPeer = vi.fn(network().createPeer);
    const send = sendFiles(
      { roomId: 'r', createPeer, client: A },
      'B',
      [file(1)],
      {
        onEnd: () => {},
      },
    );
    try {
      const requestTurn = createPeer.mock.calls[0][0].getTurnIceServers;
      expect(requestTurn).toBeTypeOf('function');
      await expect(requestTurn?.()).resolves.toEqual(iceServers);
      expect(getTurnIceServers).toHaveBeenCalled();
    } finally {
      send.cancel();
    }
  });

  it('offer → accept → the file arrives; both end done and clean up', async () => {
    const { A, B, listening } = relay();
    const net = network();
    const deps = { roomId: 'r', createPeer: net.createPeer };
    const got: ArrayBuffer[] = [];
    const ends: string[] = [];

    onIncomingTransfer({ ...deps, client: B }, incoming => {
      expect(incoming.from).toBe('A');
      expect(incoming.offer.files[0]).toMatchObject({
        name: 'photo.jpg',
        size: 100_000,
      });
      incoming.accept({
        onFile: (_, data) => got.push(data),
        onEnd: o => ends.push(`B:${o}`),
      });
    });
    const sent = file(100_000);
    sendFiles({ ...deps, client: A }, 'B', [sent], {
      onEnd: o => ends.push(`A:${o}`),
    });
    await settle();

    expect(new Uint8Array(got[0])).toEqual(new Uint8Array(sent.data));
    expect(ends.sort()).toEqual(['A:done', 'B:done']);
    expect(net.peers.every(p => p.closed)).toBe(true);
    expect(net.ice).toEqual({ added: 2, rejected: 0 });
    expect(listening()).toBe(1); // only B's onIncomingTransfer
  });

  it('holds back chunks when sendFiles enables pacing', async () => {
    const { A, B } = relay();
    const net = network();
    const deps = { roomId: 'r', createPeer: net.createPeer };
    const ends: string[] = [];
    const progress: ArrayBuffer[] = [];
    let holdProgress = true;
    let sentBytes = 0;
    net.wire.tamper = data => {
      const frame = decodeFrame(data);
      if (frame?.kind === 'chunk') sentBytes += frame.data.byteLength;
      if (holdProgress && frame?.kind === 'progress') {
        progress.push(data);
        return new ArrayBuffer(0);
      }
      return data;
    };

    onIncomingTransfer({ ...deps, client: B }, incoming => {
      incoming.accept({ onFile: () => {}, onEnd: o => ends.push(`B:${o}`) });
    });
    const sent = file(3 * 1024 * 1024);
    const send = sendFiles(
      { ...deps, client: A, paceSend: true },
      'B',
      [sent],
      {
        onEnd: o => ends.push(`A:${o}`),
      },
    );
    try {
      await settle();
      const windowBytes = 2 * 1024 * 1024;
      expect(sentBytes).toBeGreaterThanOrEqual(windowBytes);
      expect(sentBytes).toBeLessThanOrEqual(windowBytes + CHUNK_SIZE);
      expect(ends).toEqual([]);
      expect(progress.length).toBeGreaterThan(0);

      holdProgress = false;
      for (const frame of progress) net.peers[0].handlers.onData?.(frame);
      await vi.waitFor(() => expect(ends.sort()).toEqual(['A:done', 'B:done']));
      expect(sentBytes).toBe(sent.data.byteLength);
    } finally {
      send.cancel();
    }
  });

  it('many files go in one offer, up to MAX_FILES_PER_OFFER', () => {
    const { A } = relay();
    const deps = { roomId: 'r', createPeer: network().createPeer, client: A };
    const files = (n: number) => Array.from({ length: n }, () => file(1));

    expect(() =>
      sendFiles(deps, 'B', files(MAX_FILES_PER_OFFER + 1), { onEnd() {} }),
    ).toThrow(`Send at most ${MAX_FILES_PER_OFFER} files`);
    const { offer, cancel } = sendFiles(deps, 'B', files(MAX_FILES_PER_OFFER), {
      onEnd() {},
    });
    expect(offer.files).toHaveLength(MAX_FILES_PER_OFFER);
    cancel();
  });

  it('decline → the sender ends declined and no peer is made', async () => {
    const { A, B } = relay();
    const net = network();
    const deps = { roomId: 'r', createPeer: net.createPeer };
    const onEnd = vi.fn();

    onIncomingTransfer({ ...deps, client: B }, incoming => incoming.decline());
    sendFiles({ ...deps, client: A }, 'B', [file(10)], { onEnd });
    await settle();

    expect(onEnd).toHaveBeenCalledWith('declined');
    expect(net.peers).toHaveLength(1); // the sender's, now closed
    expect(net.peers[0].closed).toBe(true);
  });

  it('accepting an expired offer declines it instead', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { A, B } = relay();
    const net = network();
    const deps = { roomId: 'r', createPeer: net.createPeer };
    const senderEnd = vi.fn();
    const receiverEnd = vi.fn();

    onIncomingTransfer({ ...deps, client: B }, incoming => {
      vi.setSystemTime(incoming.offer.expiresAt + 1);
      incoming.accept({ onFile: () => {}, onEnd: receiverEnd });
    });
    sendFiles({ ...deps, client: A }, 'B', [file(10)], { onEnd: senderEnd });
    await settle();
    vi.useRealTimers();

    expect(senderEnd).toHaveBeenCalledWith('declined');
    expect(receiverEnd).toHaveBeenCalledWith('expired');
  });
});

describe('one transfer per pair of devices', () => {
  it('a second sendFiles to the same device throws until the first ends', () => {
    const { A } = relay(); // B isn't listening: the offer stays unanswered
    const deps = { roomId: 'r', createPeer: network().createPeer, client: A };

    const first = sendFiles(deps, 'B', [file(10)], { onEnd: () => {} });
    expect(() => sendFiles(deps, 'B', [file(10)], { onEnd: () => {} })).toThrow(
      'already',
    );

    first.cancel();
    expect(() =>
      sendFiles(deps, 'B', [file(10)], { onEnd: () => {} }),
    ).not.toThrow();
  });

  it('an offer from a device we are already transferring with is declined', async () => {
    const { A, B } = relay();
    const net = network();
    const handler = vi.fn();
    const bEnd = vi.fn();

    onIncomingTransfer(
      { roomId: 'r', createPeer: net.createPeer, client: A },
      handler,
    );
    sendFiles(
      { roomId: 'r', createPeer: net.createPeer, client: A },
      'B',
      [file(10)],
      {
        onEnd: () => {},
      },
    );
    sendFiles(
      { roomId: 'r', createPeer: net.createPeer, client: B },
      'A',
      [file(10)],
      {
        onEnd: bEnd,
      },
    );
    await settle();

    expect(handler).not.toHaveBeenCalled();
    expect(bEnd).toHaveBeenCalledWith('declined');
  });

  it('an unanswered offer expires after the TTL and frees the pair', () => {
    vi.useFakeTimers();
    const { A } = relay();
    const deps = { roomId: 'r', createPeer: network().createPeer, client: A };
    const onEnd = vi.fn();

    sendFiles(deps, 'B', [file(10)], { onEnd });
    vi.advanceTimersByTime(OFFER_TTL_MS);
    vi.useRealTimers();

    expect(onEnd).toHaveBeenCalledWith('expired');
    expect(() =>
      sendFiles(deps, 'B', [file(10)], { onEnd: () => {} }),
    ).not.toThrow();
  });
});

describe('drop (REQ-21)', () => {
  it('the other device leaving the room ends the transfer CHANNEL_LOST', () => {
    const { A, push, listening } = relay(); // B never answers
    const net = network();
    const deps = { roomId: 'r', createPeer: net.createPeer, client: A };
    const onEnd = vi.fn();

    sendFiles(deps, 'B', [file(10)], { onEnd });
    push('A', 'room:peers', { roomKey: 'r', peers: [{ id: 'B' }] });
    expect(onEnd).not.toHaveBeenCalled();
    push('A', 'room:peers', { roomKey: 'r', peers: [{ id: 'A' }] });

    expect(onEnd).toHaveBeenCalledExactlyOnceWith('CHANNEL_LOST');
    expect(net.peers[0].closed).toBe(true);
    expect(listening()).toBe(0);
    expect(() =>
      sendFiles(deps, 'B', [file(10)], { onEnd: () => {} }),
    ).not.toThrow();
  });

  it('a failed connection before the channel opens ends CHANNEL_LOST at once', () => {
    const { A } = relay();
    const net = network();
    const onEnd = vi.fn();

    sendFiles(
      { roomId: 'r', createPeer: net.createPeer, client: A },
      'B',
      [file(10)],
      { onEnd },
    );
    net.peers[0].setConnection('failed');

    expect(onEnd).toHaveBeenCalledExactlyOnceWith('CHANNEL_LOST');
    expect(net.peers[0].closed).toBe(true);
  });

  it('a room:peers blip while the channel is open does not end the transfer', async () => {
    const { A, B, push } = relay();
    const net = network();
    const deps = { roomId: 'r', createPeer: net.createPeer };
    const ends: string[] = [];
    let blipped = false;

    onIncomingTransfer({ ...deps, client: B }, incoming =>
      incoming.accept({
        onFile: () => {},
        onProgress() {
          if (blipped) return;
          blipped = true;
          // Both sockets reconnect: each is missing from the other's list.
          push('A', 'room:peers', { roomKey: 'r', peers: [{ id: 'A' }] });
          push('B', 'room:peers', { roomKey: 'r', peers: [{ id: 'B' }] });
        },
        onEnd: o => ends.push(`B:${o}`),
      }),
    );
    sendFiles({ ...deps, client: A }, 'B', [file(300_000)], {
      onEnd: o => ends.push(`A:${o}`),
    });
    await settle();

    expect(blipped).toBe(true);
    expect(ends.sort()).toEqual(['A:done', 'B:done']);
  });

  it('a channel that never opens ends CHANNEL_LOST after OPEN_TIMEOUT_MS', async () => {
    vi.useFakeTimers();
    const { A, B } = relay();
    const net = network();
    const deps = { roomId: 'r', createPeer: net.createPeer };
    const senderEnd = vi.fn();

    // CO-9: B cancels before the channel opens; A only sees it never open.
    onIncomingTransfer({ ...deps, client: B }, incoming =>
      incoming.accept({ onFile: () => {}, onEnd: () => {} }).cancel(),
    );
    sendFiles({ ...deps, client: A }, 'B', [file(10)], { onEnd: senderEnd });
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS - 1);
    expect(senderEnd).not.toHaveBeenCalled();
    expect(net.peers[1].closed).toBe(true); // nothing buffered to wait for
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();

    expect(senderEnd).toHaveBeenCalledExactlyOnceWith('CHANNEL_LOST');
    expect(() =>
      sendFiles({ ...deps, client: A }, 'B', [file(10)], { onEnd: () => {} }),
    ).not.toThrow();
  });
});

describe('resume after the channel drops', () => {
  afterEach(() => vi.useRealTimers());
  const devices = {
    A: { id: 'A', deviceUuid: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d' },
    B: { id: 'B', deviceUuid: '2b3c4d5e-6f70-4b8c-9d0e-1f2a3b4c5d6e' },
  };
  const B2 = { ...devices.B, id: 'B2' };

  /** A → B with the channel cut at B's first progress; B then comes back as B2. */
  function dropped({
    cut: drop = net => net.peers[1].cut(),
    before,
  }: {
    cut?: (net: ReturnType<typeof network>) => void;
    /** Runs at B's first progress, just before the cut. */
    before?: (
      r: ReturnType<typeof relay>,
      known: Record<string, unknown>,
    ) => void;
  } = {}) {
    const r = relay();
    const net = network();
    const known: Record<string, { id: string; deviceUuid: string }> = {
      ...devices,
      B2,
    };
    const deps = {
      roomId: 'r',
      createPeer: net.createPeer,
      peerOf: (id: string) => known[id] as never,
    };
    const ends: string[] = [];
    const interrupted: string[] = [];
    const offered = vi.fn();
    const got: ArrayBuffer[] = [];
    let cut = false;
    let received: { cancel(): void } | undefined;

    const stopIn = onIncomingTransfer({ ...deps, client: r.B }, incoming => {
      offered();
      received = incoming.accept({
        onFile: (_, data) => got.push(data),
        onProgress() {
          if (cut) return;
          cut = true;
          before?.(r, known);
          drop(net);
        },
        onInterrupted: () => interrupted.push('B'),
        onEnd: o => ends.push(`B:${o}`),
      });
    });
    const sent = file(3_000_000);
    const out = sendFiles({ ...deps, client: r.A }, 'B', [sent], {
      onInterrupted: () => interrupted.push('A'),
      onEnd: o => ends.push(`A:${o}`),
    });
    const comeBack = () => {
      r.reconnect('B', 'B2');
      r.push('A', 'room:peers', { roomKey: 'r', peers: [devices.A, B2] });
    };
    return {
      ...r,
      net,
      known,
      ends,
      interrupted,
      offered,
      got,
      sent,
      out,
      cancelIn: () => received?.cancel(),
      /** B's app reloads: a fresh listener that knows no transfer. */
      reload(handler: (t: IncomingTransfer) => void) {
        stopIn();
        onIncomingTransfer({ ...deps, client: r.B }, handler);
      },
      comeBack,
    };
  }

  it('a failed connection interrupts both sides at once', async () => {
    const t = dropped({ cut: net => net.peers[0].setConnection('failed') });
    await settle();

    expect(t.interrupted.sort()).toEqual(['A', 'B']);
    expect(t.ends).toEqual([]);
  });

  it('a disconnected connection ends CHANNEL_LOST only after the grace', async () => {
    vi.useFakeTimers();
    const { A } = relay();
    const net = network();
    const onEnd = vi.fn();
    sendFiles(
      { roomId: 'r', createPeer: net.createPeer, client: A },
      'B',
      [file(10)],
      { onEnd },
    );
    await vi.advanceTimersByTimeAsync(0);

    net.peers[0].setConnection('disconnected');
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS - 1);
    expect(onEnd).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith('CHANNEL_LOST');
  });

  it('a reconnect during the grace keeps the transfer alive', async () => {
    vi.useFakeTimers();
    const { A } = relay();
    const net = network();
    const onEnd = vi.fn();
    const started = sendFiles(
      { roomId: 'r', createPeer: net.createPeer, client: A },
      'B',
      [file(10)],
      { onEnd },
    );
    await vi.advanceTimersByTimeAsync(0);

    net.peers[0].setConnection('disconnected');
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS - 1);
    net.peers[0].setConnection('connected');
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    expect(onEnd).not.toHaveBeenCalled();

    started.cancel();
    vi.useRealTimers();
    expect(onEnd).toHaveBeenCalledWith('cancelled');
  });

  it('both sides wait, then the sender resumes when the device is back', async () => {
    const t = dropped();
    await settle();
    expect(t.interrupted.sort()).toEqual(['A', 'B']);
    expect(t.ends).toEqual([]);

    t.comeBack();
    await vi.waitFor(() => expect(t.ends.sort()).toEqual(['A:done', 'B:done']));

    expect(t.offered).toHaveBeenCalledOnce(); // no second prompt
    expect(sameBytes(t.got[0], t.sent.data)).toBe(true);
    expect(t.net.peers.every(p => p.closed)).toBe(true);
    expect(t.listening()).toBe(1); // only B's onIncomingTransfer
  });

  it('the receiver ignores that offer from any other device', async () => {
    const t = dropped();
    await settle();
    // Someone else now holds the socket id the offer comes from.
    t.known.A = {
      ...devices.A,
      deviceUuid: '3c4d5e6f-7081-4c9d-8e1f-2a3b4c5d6e7f',
    };

    t.comeBack();
    await settle();

    expect(t.offered).toHaveBeenCalledOnce();
    expect(t.ends).toEqual([]);
    expect(t.got).toEqual([]);
    t.out.cancel();
  });

  it('retries on its own while the device stays in the room', async () => {
    vi.useFakeTimers();
    const t = dropped(); // only the channel went: no room:peers push
    await vi.advanceTimersByTimeAsync(0);
    expect(t.interrupted.sort()).toEqual(['A', 'B']);

    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);
    vi.useRealTimers();

    expect(t.ends.sort()).toEqual(['A:done', 'B:done']);
    expect(sameBytes(t.got[0], t.sent.data)).toBe(true);
  });

  it('a resume waits out both sides asking for TURN servers', async () => {
    vi.useFakeTimers();
    const t = dropped();
    await vi.advanceTimersByTimeAsync(0);
    const slowTurn = () =>
      new Promise<[]>(r => setTimeout(() => r([]), TURN_TIMEOUT_MS));
    vi.spyOn(t.A, 'getTurnIceServers').mockImplementation(slowTurn);
    vi.spyOn(t.B, 'getTurnIceServers').mockImplementation(slowTurn);

    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS + 2 * TURN_TIMEOUT_MS);
    vi.useRealTimers();

    expect(t.ends.sort()).toEqual(['A:done', 'B:done']);
  });

  it('ends CHANNEL_LOST on both sides when the device stays away', async () => {
    vi.useFakeTimers();
    const t = dropped();
    await vi.advanceTimersByTimeAsync(0);
    delete t.known.B;
    t.reconnect('B', 'gone');
    await vi.advanceTimersByTimeAsync(RESUME_TTL_MS - 1);
    expect(t.ends).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();

    expect(t.ends.sort()).toEqual(['A:CHANNEL_LOST', 'B:CHANNEL_LOST']);
    expect(t.listening()).toBe(1);
  });

  it('the hold ending mid-attempt tears that attempt down too', async () => {
    vi.useFakeTimers();
    const t = dropped();
    await vi.advanceTimersByTimeAsync(0);
    // No timed retries (B isn't listed), and B ignores the re-offer: the
    // one attempt below is still waiting for an answer when the hold ends.
    delete t.known.B;
    t.known.A = {
      ...devices.A,
      deviceUuid: '3c4d5e6f-7081-4c9d-8e1f-2a3b4c5d6e7f',
    };
    await vi.advanceTimersByTimeAsync(RESUME_TTL_MS - 1_000);
    t.push('A', 'room:peers', { roomKey: 'r', peers: [devices.A, devices.B] });
    expect(t.net.peers.filter(p => !p.closed)).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();

    expect(t.ends.sort()).toEqual(['A:CHANNEL_LOST', 'B:CHANNEL_LOST']);
    expect(t.net.peers.every(p => p.closed)).toBe(true);
    expect(t.listening()).toBe(1);
  });

  it('resumes when only the sender saw the channel go', async () => {
    vi.useFakeTimers();
    // B still holds its old link (busy with A) when the re-offer comes.
    const t = dropped({ cut: net => net.peers[0].closeHere() });
    await vi.advanceTimersByTimeAsync(0);
    expect(t.interrupted).toEqual(['A']);

    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);

    expect(t.ends.sort()).toEqual(['A:done', 'B:done']);
    expect(t.offered).toHaveBeenCalledOnce();
    expect(sameBytes(t.got[0], t.sent.data)).toBe(true);
  });

  it('retargets to a new socket id it heard of while the old channel was up', async () => {
    vi.useFakeTimers();
    const t = dropped({
      before(r, known) {
        r.reconnect('B', 'B2');
        delete known.B;
        r.push('A', 'room:peers', { roomKey: 'r', peers: [devices.A, B2] });
      },
    });
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);

    expect(t.ends.sort()).toEqual(['A:done', 'B:done']);
  });

  it('a re-offer for a transfer the receiver ended is declined, not asked again', async () => {
    const t = dropped();
    await settle();
    t.cancelIn();

    t.comeBack();
    await vi.waitFor(() =>
      expect(t.ends.sort()).toEqual(['A:declined', 'B:cancelled']),
    );
    expect(t.offered).toHaveBeenCalledOnce();
  });

  it('a receiver that reloaded is asked once; the retry is declined', async () => {
    vi.useFakeTimers();
    const t = dropped();
    await vi.advanceTimersByTimeAsync(0);
    const prompted = vi.fn(); // nobody answers it
    t.reload(prompted);

    t.comeBack(); // a re-offer: prompt
    // The unanswered re-offer expires, then its retry.
    await vi.advanceTimersByTimeAsync(
      2 * OPEN_TIMEOUT_MS + 2 * TURN_TIMEOUT_MS,
    );

    expect(prompted).toHaveBeenCalledOnce();
    expect(t.ends).toEqual(['A:declined']);
  });

  it('a damaged file ends HASH_MISMATCH on both sides, not interrupted', async () => {
    const t = dropped({ cut: () => {} });
    let flipped = false;
    t.net.wire.tamper = data => {
      const bytes = new Uint8Array(data.slice(0));
      if (bytes[0] === 0 && !flipped) {
        flipped = true; // a chunk frame: flip a payload bit
        bytes[bytes.length - 1] ^= 1;
      }
      return bytes.buffer;
    };
    await vi.waitFor(() =>
      expect(t.ends.sort()).toEqual(['A:HASH_MISMATCH', 'B:HASH_MISMATCH']),
    );
    expect(t.interrupted).toEqual([]);
  });

  // The cancel frame waits behind buffered chunks: closing at once lost it,
  // and the other side sat interrupted for the whole resume hold.
  it.each([
    ['the sender', 'out'],
    ['the receiver', 'in'],
  ] as const)(
    'a cancel from %s mid-transfer ends cancelled on both sides',
    async (_, side) => {
      const t = dropped({
        cut: () => (side === 'out' ? t.out.cancel() : t.cancelIn()),
      });
      await vi.waitFor(() =>
        expect(t.ends.sort()).toEqual(['A:cancelled', 'B:cancelled']),
      );

      expect(t.interrupted).toEqual([]);
      expect(t.net.peers.every(p => p.closed)).toBe(true);
    },
  );

  it('closes OPEN_TIMEOUT_MS after a cancel the other side never reads', async () => {
    vi.useFakeTimers();
    const t = dropped({
      cut() {
        t.net.wire.tamper = () => new ArrayBuffer(0); // unreadable from here
        t.out.cancel();
      },
    });
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS - 1);
    expect(t.ends).toEqual(['A:cancelled']);
    expect(t.net.peers[0].closed).toBe(false);

    await vi.advanceTimersByTimeAsync(1);

    expect(t.net.peers[0].closed).toBe(true);
  });

  it('cancel while interrupted ends cancelled and frees the pair', async () => {
    const t = dropped();
    await settle();

    t.out.cancel();

    expect(t.ends).toEqual(['A:cancelled']);
    expect(() =>
      sendFiles(
        { roomId: 'r', createPeer: t.net.createPeer, client: t.A },
        'B',
        [file(10)],
        { onEnd: () => {} },
      ).cancel(),
    ).not.toThrow();
  });
});
