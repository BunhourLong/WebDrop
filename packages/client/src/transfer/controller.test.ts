import { describe, expect, it, vi } from 'vitest';
import type { IceCandidate, SessionDescription } from '@webdrop/shared';
import { MAX_FILES_PER_OFFER } from '@webdrop/shared/firestore';
import type { CreatePeer, Peer, PeerOptions } from '../peer';
import type { SignallingClient } from '../signaling.client';
import {
  OFFER_TTL_MS,
  OPEN_TIMEOUT_MS,
  onIncomingTransfer,
  sendFiles,
} from './controller';

/** Two signalling clients ('A', 'B') joined through a fake relay. */
function relay() {
  const listeners = { A: new Map(), B: new Map() } as Record<
    string,
    Map<string, Set<(p: unknown) => void>>
  >;
  const client = (self: 'A' | 'B') => {
    const deliver =
      (event: string) =>
      async ({ to, ...rest }: { to: string }) => {
        for (const fn of listeners[to].get(event) ?? []) {
          fn({ ...rest, from: self });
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
  return { A: client('A'), B: client('B'), listening, push };
}

/**
 * Fake peers that connect once each side has added a remote candidate. Like
 * real WebRTC, a candidate is gathered during setLocalDescription and adding
 * one before the remote description throws.
 */
function network() {
  const peers: FakePeer[] = [];
  const ice = { added: 0, rejected: 0 };
  class FakePeer implements Peer {
    state = 'new' as const;
    bufferedAmount = 0;
    remote = false;
    candidates = 0;
    closed = false;
    other?: FakePeer;
    constructor(
      readonly peerId: string,
      readonly handlers: PeerOptions['handlers'],
    ) {
      peers.push(this);
    }
    private setLocal(type: SessionDescription['type']) {
      this.handlers.onIceCandidate?.({ candidate: `c-${type}` });
      return { type, sdp: type };
    }
    private maybeOpen() {
      const [a, b] = peers;
      if (a?.candidates && b?.candidates && !a.other) {
        a.other = b;
        b.other = a;
        queueMicrotask(() => {
          a.handlers.onOpen?.();
          b.handlers.onOpen?.();
        });
      }
    }
    async createOffer() {
      return this.setLocal('offer');
    }
    async createAnswer() {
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
      this.other!.handlers.onData?.(data);
    }
    async drained() {}
    close() {
      if (this.closed) return;
      this.closed = true;
      this.other?.handlers.onClose?.();
    }
  }
  const createPeer: CreatePeer = ({ peerId, handlers }) =>
    new FakePeer(peerId, handlers);
  return { peers, ice, createPeer };
}

const file = (n: number) => ({
  name: 'photo.jpg',
  mime: 'image/jpeg',
  data: Uint8Array.from({ length: n }, (_, i) => i % 251).buffer,
});
const settle = () => new Promise(r => setTimeout(r, 0));

describe('sendFiles / onIncomingTransfer', () => {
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
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();

    expect(senderEnd).toHaveBeenCalledExactlyOnceWith('CHANNEL_LOST');
    expect(() =>
      sendFiles({ ...deps, client: A }, 'B', [file(10)], { onEnd: () => {} }),
    ).not.toThrow();
  });
});
