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
import { CHUNK_SIZE, decodeFrame, encodeFrame } from './chunker';
import type { FileSink } from './transfer';
import {
  DISCONNECT_GRACE_MS,
  type IncomingTransfer,
  type OutgoingFile,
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
  /** Peers that can't be made (true): createPeer throws for that remote. */
  const failPeer = { when: (_peerId: string) => false };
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
  const createPeer: CreatePeer = ({ peerId, handlers, getTurnIceServers }) => {
    if (failPeer.when(peerId)) throw new Error('RTCPeerConnection failed');
    return new FakePeer(peerId, handlers, getTurnIceServers);
  };
  return { peers, ice, createPeer, wire, failPeer };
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
    files,
    open,
  }: {
    cut?: (net: ReturnType<typeof network>) => void;
    /** Sent instead of `sent`. */
    files?: OutgoingFile[];
    /** B streams to this instead of keeping the file in memory. */
    open?: () => FileSink;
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
        ...(open && { open }),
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
    const out = sendFiles({ ...deps, client: r.A }, 'B', files ?? [sent], {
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
      stopIn,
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

  /** A file read a block at a time; `fail` swaps what each read gives. */
  const readable = (data: ArrayBuffer) => {
    const src = {
      read: async (start: number, end: number) => data.slice(start, end),
    };
    const out: OutgoingFile = {
      name: 'big.bin',
      mime: 'application/octet-stream',
      size: data.byteLength,
      read: (start, end) => src.read(start, end),
    };
    return { out, src };
  };
  const sink = () => ({
    write: vi.fn(async (_: ArrayBuffer) => {}),
    save: vi.fn(async () => {}),
    discard: vi.fn(),
  });

  // Each side's own cancel (an engine one, not the user's) must reach the
  // other side: closing at once lost the frame and left it interrupted.
  it.each([
    ['a failed read', () => Promise.reject(new Error('gone'))],
    ['a short read', async () => new ArrayBuffer(10)],
  ])('%s after a resume ends cancelled on both sides', async (_, read) => {
    const { out, src } = readable(file(3_000_000).data);
    const t = dropped({ files: [out] });
    await settle();
    src.read = read;

    t.comeBack();
    await vi.waitFor(() =>
      expect(t.ends.sort()).toEqual(['A:cancelled', 'B:cancelled']),
    );
  });

  it.each([
    ['write', (s: ReturnType<typeof sink>) => s.write],
    ['save', (s: ReturnType<typeof sink>) => s.save],
  ])('a failed sink %s ends cancelled on both sides', async (_, which) => {
    const s = sink();
    which(s).mockRejectedValue(new Error('disk full'));
    const t = dropped({ cut: () => {}, files: [file(100_000)], open: () => s });

    await vi.waitFor(() =>
      expect(t.ends.sort()).toEqual(['A:cancelled', 'B:cancelled']),
    );
    expect(t.interrupted).toEqual([]);
  });

  it('a read in flight when the channel goes does not cancel', async () => {
    const data = file(3_000_000).data;
    const { out, src } = readable(data);
    const t = dropped({ files: [out] });
    let fail!: () => void;
    // Every read after the first block waits: one is in flight at the cut.
    const read = src.read;
    src.read = (start, end) =>
      start === 0
        ? read(start, end)
        : new Promise((_, reject) => (fail = () => reject(new Error('gone'))));
    await settle();
    expect(t.interrupted.sort()).toEqual(['A', 'B']);

    src.read = read;
    fail();
    await settle();
    expect(t.ends).toEqual([]);

    t.comeBack();
    await vi.waitFor(() => expect(t.ends.sort()).toEqual(['A:done', 'B:done']));
    expect(sameBytes(t.got[0], data)).toBe(true);
  });

  it('a channel that opens before the answer is acked stays open', async () => {
    vi.useFakeTimers();
    const data = file(100_000).data;
    const { out, src } = readable(data);
    let release!: () => void;
    const read = src.read;
    src.read = (start, end) =>
      new Promise<void>(r => (release = r)).then(() => read(start, end));
    const t = dropped({ cut: () => {}, files: [out] });
    let ack!: () => void;
    const sendAnswer = t.B.sendAnswer.bind(t.B);
    vi.spyOn(t.B, 'sendAnswer').mockImplementation(async payload => {
      await sendAnswer(payload);
      await new Promise<void>(r => (ack = r));
    });
    await vi.advanceTimersByTimeAsync(0);
    // A's candidate reached B; B's comes another way: the channel opens.
    await t.net.peers[0].addIceCandidate({ candidate: 'peer-reflexive' });
    await vi.advanceTimersByTimeAsync(0);

    ack();
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);
    expect(t.interrupted).toEqual([]);

    src.read = read;
    release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.ends.sort()).toEqual(['A:done', 'B:done']);
    expect(t.interrupted).toEqual([]);
  });

  /** The channel goes just before the receiver's `done` lands. */
  const loseDone = (net: ReturnType<typeof network>) => {
    const lost = { yes: false };
    net.wire.tamper = data => {
      const frame = decodeFrame(data);
      if (lost.yes || frame?.kind !== 'done' || frame.sha256.length) {
        return data;
      }
      lost.yes = true;
      net.peers[1].cut();
      return new ArrayBuffer(0);
    };
    return lost;
  };

  it('a done frame lost with the channel is sent again on the re-offer', async () => {
    const t = dropped({ cut: () => {} });
    const lost = loseDone(t.net);
    await settle();
    expect(lost.yes).toBe(true);
    expect(t.interrupted).toEqual(['A']);

    t.comeBack();
    await vi.waitFor(() => expect(t.ends.sort()).toEqual(['A:done', 'B:done']));
    expect(t.offered).toHaveBeenCalledOnce();
  });

  it('a bare done on a resumed channel, not a resume, does not end it done', async () => {
    vi.useFakeTimers();
    const t = dropped(); // mid-transfer: the sender hasn't sent its done
    await vi.advanceTimersByTimeAsync(0);
    expect(t.interrupted.sort()).toEqual(['A', 'B']);
    // Whoever answers the re-offer says done instead of where it is.
    t.net.wire.tamper = data =>
      decodeFrame(data)?.kind === 'resume'
        ? encodeFrame({ kind: 'done', sha256: [] })
        : data;

    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS + 1_000);

    expect(t.ends).toEqual([]);
    await vi.advanceTimersByTimeAsync(RESUME_TTL_MS);
    expect(t.ends).toEqual(['A:CHANNEL_LOST']);
  });

  it("a re-offer answered done without the receiver's token does not end it done", async () => {
    vi.useFakeTimers();
    const t = dropped({ cut: () => {} });
    loseDone(t.net);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.ends).toEqual(['B:done']);
    expect(t.interrupted).toEqual(['A']);
    let bare = 0;
    t.net.wire.tamper = data => {
      const frame = decodeFrame(data);
      if (frame?.kind === 'resume') return new ArrayBuffer(0);
      if (frame?.kind === 'done' && !frame.sha256.length) bare++;
      return data;
    };

    await vi.advanceTimersByTimeAsync(3 * OPEN_TIMEOUT_MS);
    expect(bare).toBeGreaterThan(0);
    expect(t.ends).toEqual(['B:done']);

    t.net.wire.tamper = data => data; // the receiver's own ack gets through
    await vi.advanceTimersByTimeAsync(3 * OPEN_TIMEOUT_MS);
    expect(t.ends.sort()).toEqual(['A:done', 'B:done']);
  });

  it('a channel lost before the first resume ends CHANNEL_LOST, not interrupted', async () => {
    const t = dropped({ cut: () => {} });
    t.net.wire.tamper = data =>
      decodeFrame(data)?.kind === 'resume' ? new ArrayBuffer(0) : data;
    await settle();
    expect(t.ends).toEqual([]);

    t.net.peers[0].cut();

    expect(t.ends).toEqual(['A:CHANNEL_LOST']);
    expect(t.interrupted).toEqual(['B']);
  });

  it('a channel lost while the receiver saves still ends done on both sides', async () => {
    const s = sink();
    s.save.mockImplementation(async () => t.net.peers[1].cut());
    const t = dropped({ cut: () => {}, files: [file(100_000)], open: () => s });
    await settle();
    expect(t.ends).toEqual(['B:done']);

    t.comeBack();
    await vi.waitFor(() => expect(t.ends.sort()).toEqual(['A:done', 'B:done']));
    expect(s.discard).not.toHaveBeenCalled();
  });

  it('the receiver discards a partial file once when the hold ends', async () => {
    vi.useFakeTimers();
    const s = sink();
    // The channel goes at the first write: the rest never arrives.
    s.write.mockImplementationOnce(async () => t.net.peers[1].cut());
    const t = dropped({
      cut: () => {},
      files: [file(3_000_000)],
      open: () => s,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(t.interrupted.sort()).toEqual(['A', 'B']);
    delete t.known.B;
    t.reconnect('B', 'gone');

    await vi.advanceTimersByTimeAsync(RESUME_TTL_MS);

    expect(t.ends.sort()).toEqual(['A:CHANNEL_LOST', 'B:CHANNEL_LOST']);
    expect(s.discard).toHaveBeenCalledOnce();
    expect(s.save).not.toHaveBeenCalled();
  });

  it('resumes in the room the device moved to', async () => {
    const t = dropped();
    await settle();
    const signals = [
      vi.spyOn(t.A, 'sendOffer'),
      vi.spyOn(t.A, 'sendIceCandidate'),
      vi.spyOn(t.B, 'sendAnswer'),
      vi.spyOn(t.B, 'sendIceCandidate'),
    ];

    t.reconnect('B', 'B2');
    t.push('A', 'room:peers', { roomKey: 'r2', peers: [devices.A, B2] });
    await vi.waitFor(() => expect(t.ends.sort()).toEqual(['A:done', 'B:done']));

    for (const spy of signals) {
      expect(spy).toHaveBeenCalled();
      for (const [payload] of spy.mock.calls) {
        expect(payload).toMatchObject({ roomId: 'r2' });
      }
    }
  });

  it('waits for its own socket to reconnect before retrying', async () => {
    vi.useFakeTimers();
    const t = dropped();
    await vi.advanceTimersByTimeAsync(0);
    const socket = t.A.socket as { connected?: boolean };
    socket.connected = false;
    const offers = vi.spyOn(t.A, 'sendOffer');
    const peers = t.net.peers.length;

    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);
    expect(t.net.peers).toHaveLength(peers);
    expect(offers).not.toHaveBeenCalled();

    socket.connected = true;
    t.push('A', 'room:peers', { roomKey: 'r', peers: [devices.A, devices.B] });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.ends.sort()).toEqual(['A:done', 'B:done']);
  });

  it('a peer that fails to start while acking done does not leave the device busy', async () => {
    vi.useFakeTimers();
    const t = dropped({ cut: () => {} });
    loseDone(t.net);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.ends).toEqual(['B:done']);
    let failed = false;
    t.net.failPeer.when = id => id === 'A' && !failed && (failed = true);

    t.comeBack(); // B can't make the peer for this re-offer: A's expires
    await vi.advanceTimersByTimeAsync(
      2 * OPEN_TIMEOUT_MS + 2 * TURN_TIMEOUT_MS + 1_000,
    );

    expect(failed).toBe(true);
    expect(t.ends.sort()).toEqual(['A:done', 'B:done']);
  });

  it('a done ack expires with the resume hold: a later re-offer is declined', async () => {
    vi.useFakeTimers();
    const t = dropped({ cut: () => {} });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.ends.sort()).toEqual(['A:done', 'B:done']);
    await vi.advanceTimersByTimeAsync(RESUME_TTL_MS);
    const answers = vi.spyOn(t.B, 'sendAnswer');
    const peers = t.net.peers.length;

    await t.A.sendOffer({
      roomId: 'r',
      to: 'B',
      description: { type: 'offer', sdp: 'offer' },
      offer: t.out.offer,
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(answers).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ description: { type: 'rollback', sdp: '' } }),
    );
    expect(t.net.peers).toHaveLength(peers);
  });

  it('a room change while a resume offer is being made restarts it there', async () => {
    const t = dropped();
    await settle();
    expect(t.interrupted.sort()).toEqual(['A', 'B']);
    let make!: () => void;
    vi.spyOn(t.A, 'getTurnIceServers').mockImplementationOnce(
      () => new Promise(r => (make = () => r([]))),
    );
    t.push('A', 'room:peers', { roomKey: 'r1', peers: [devices.A, devices.B] });
    const offers = vi.spyOn(t.A, 'sendOffer');
    const ice = vi.spyOn(t.A, 'sendIceCandidate');

    t.push('A', 'room:peers', { roomKey: 'r2', peers: [devices.A, devices.B] });
    make(); // the stale r1 offer is ready now
    await vi.waitFor(() => expect(t.ends.sort()).toEqual(['A:done', 'B:done']));

    for (const spy of [offers, ice]) {
      expect(spy).toHaveBeenCalled();
      for (const [payload] of spy.mock.calls) {
        expect(payload).toMatchObject({ roomId: 'r2' });
      }
    }
  });

  it('a room change while the first offer is being made restarts it there', async () => {
    const r = relay();
    const net = network();
    const deps = {
      roomId: 'r1',
      createPeer: net.createPeer,
      peerOf: (id: string) => devices[id as 'A' | 'B'] as never,
    };
    const ends: string[] = [];
    const offered = vi.fn();
    onIncomingTransfer({ ...deps, client: r.B }, incoming => {
      offered();
      incoming.accept({ onFile: () => {}, onEnd: o => ends.push(`B:${o}`) });
    });
    let make!: () => void;
    vi.spyOn(r.A, 'getTurnIceServers').mockImplementationOnce(
      () => new Promise(res => (make = () => res([]))),
    );
    const offers = vi.spyOn(r.A, 'sendOffer');
    const ice = vi.spyOn(r.A, 'sendIceCandidate');
    sendFiles({ ...deps, client: r.A }, 'B', [file(100_000)], {
      onEnd: o => ends.push(`A:${o}`),
    });

    r.push('A', 'room:peers', { roomKey: 'r2', peers: [devices.A, devices.B] });
    make();
    await vi.waitFor(() => expect(ends.sort()).toEqual(['A:done', 'B:done']));

    expect(offered).toHaveBeenCalledOnce();
    for (const spy of [offers, ice]) {
      expect(spy).toHaveBeenCalled();
      for (const [payload] of spy.mock.calls) {
        expect(payload).toMatchObject({ roomId: 'r2' });
      }
    }
  });

  it('a room change while the first offer is being made never retargets it', async () => {
    const r = relay();
    const net = network();
    // A new socket claims B's device (deviceUuid) in the new room.
    const replacement = { ...devices.B, id: 'X' };
    const deps = {
      roomId: 'r1',
      createPeer: net.createPeer,
      peerOf: (id: string) =>
        ({ ...devices, X: replacement }[id as 'A'] as never),
    };
    const ends: string[] = [];
    let make!: () => void;
    vi.spyOn(r.A, 'getTurnIceServers').mockImplementationOnce(
      () => new Promise(res => (make = () => res([]))),
    );
    const offers = vi.spyOn(r.A, 'sendOffer');
    sendFiles({ ...deps, client: r.A }, 'B', [file(100_000)], {
      onEnd: o => ends.push(`A:${o}`),
    });

    r.push('A', 'room:peers', {
      roomKey: 'r2',
      peers: [devices.A, replacement],
    });
    make();
    await vi.waitFor(() => expect(ends).toEqual(['A:CHANNEL_LOST']));

    expect(net.peers.map(p => p.peerId)).not.toContain('X');
    expect(offers.mock.calls.filter(([p]) => p.to === 'X')).toHaveLength(0);
  });

  it('a replaced peer opening late does not stop the next room restart', async () => {
    const t = dropped();
    await settle();
    expect(t.interrupted.sort()).toEqual(['A', 'B']);
    const makes: (() => void)[] = [];
    const pending = () => new Promise<[]>(r => makes.push(() => r([])));
    vi.spyOn(t.A, 'getTurnIceServers')
      .mockImplementationOnce(pending)
      .mockImplementationOnce(pending);
    const offers = vi.spyOn(t.A, 'sendOffer');
    const ice = vi.spyOn(t.A, 'sendIceCandidate');
    const r1 = t.net.peers.length;
    const room = (roomKey: string) =>
      t.push('A', 'room:peers', { roomKey, peers: [devices.A, devices.B] });

    room('r1');
    room('r2'); // r1's peer is replaced; r2's offer is still being made
    t.net.peers[r1].handlers.onOpen?.(); // the replaced peer, late
    room('r3');
    makes.forEach(make => make());
    await vi.waitFor(() => expect(t.ends.sort()).toEqual(['A:done', 'B:done']));

    for (const spy of [offers, ice]) {
      expect(spy).toHaveBeenCalled();
      for (const [payload] of spy.mock.calls) {
        expect(payload).toMatchObject({ roomId: 'r3' });
      }
    }
  });

  it('a read in flight when an unresumable channel goes does not send', async () => {
    const r = relay();
    const net = network();
    const deps = { roomId: 'r', createPeer: net.createPeer }; // no peerOf
    const ends: string[] = [];
    onIncomingTransfer({ ...deps, client: r.B }, incoming =>
      incoming.accept({ onFile: () => {}, onEnd: () => {} }),
    );
    const { out, src } = readable(file(100_000).data);
    let short: (() => void) | undefined;
    src.read = () =>
      new Promise(res => (short = () => res(new ArrayBuffer(0))));
    sendFiles({ ...deps, client: r.A }, 'B', [out], {
      onEnd: o => ends.push(`A:${o}`),
    });
    await settle();
    expect(short).toBeDefined();

    net.peers[0].cut();
    expect(ends).toEqual(['A:CHANNEL_LOST']);
    const send = vi.spyOn(net.peers[0], 'send');
    short!();
    await settle();

    expect(send).not.toHaveBeenCalled();
    expect(ends).toEqual(['A:CHANNEL_LOST']);
  });

  it("a room restart stops the replaced attempt's read loop", async () => {
    const data = file(3_000_000).data;
    const { out, src } = readable(data);
    const t = dropped({ files: [out] });
    let resumeFrame: ArrayBuffer | undefined;
    t.net.wire.tamper = d => {
      if (decodeFrame(d)?.kind === 'resume') resumeFrame ??= d;
      return d;
    };
    await settle();
    expect(t.interrupted.sort()).toEqual(['A', 'B']);
    const makes: (() => void)[] = [];
    const pending = () => new Promise<[]>(r => makes.push(() => r([])));
    vi.spyOn(t.A, 'getTurnIceServers')
      .mockImplementationOnce(pending)
      .mockImplementationOnce(pending);
    const room = (roomKey: string) =>
      t.push('A', 'room:peers', { roomKey, peers: [devices.A, devices.B] });

    room('r1');
    // r1's link streams before it counts as open: its read is in flight.
    let short!: () => void;
    const read = src.read;
    src.read = () => new Promise(r => (short = () => r(new ArrayBuffer(0))));
    t.net.peers.at(-1)!.handlers.onData?.(resumeFrame!);
    room('r2');
    src.read = read;
    short(); // the replaced loop's read comes back short
    await settle();
    expect(t.ends).toEqual([]);

    makes.forEach(make => make());
    await vi.waitFor(() => expect(t.ends.sort()).toEqual(['A:done', 'B:done']));
    expect(sameBytes(t.got[0], data)).toBe(true);
  });

  it('a transfer that ends done after unsubscribe leaves no ack timer', async () => {
    vi.useFakeTimers();
    const s = sink();
    let save!: () => void;
    s.save.mockImplementation(() => new Promise<void>(r => (save = r)));
    const t = dropped({ cut: () => {}, files: [file(100_000)], open: () => s });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(s.save).toHaveBeenCalledOnce();

    t.stopIn();
    save();
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS + 1);

    expect(t.ends.sort()).toEqual(['A:done', 'B:done']);
    expect(vi.getTimerCount()).toBe(0);
  });
});
