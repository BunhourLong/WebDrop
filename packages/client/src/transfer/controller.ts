/**
 * One transfer end to end (CO-4/5/6): the offer + SDP over `signal:offer`,
 * accept = a normal answer, decline = a `rollback` answer, ICE relayed, then
 * the engine (./transfer) on the data channel.
 *
 * Each side holds its own ICE candidates until the descriptions are
 * exchanged, so the other side never gets one before it has a peer and a
 * remote description to add it to.
 *
 * One transfer per pair of devices at a time (answers and ICE are matched
 * by peer, they carry no offerId): `sendFiles` throws while one runs, and an
 * offer from that device is declined.
 *
 * A channel lost after it opened interrupts the transfer instead of ending
 * it: the engines keep their state, the sender re-offers the same offerId to
 * the same device (its socket id may be new) and the receiver accepts that
 * without asking. Not resumed within RESUME_TTL_MS, it ends CHANNEL_LOST.
 */
import type {
  IceCandidate,
  IncomingAnswerPayload,
  IncomingIcePayload,
  IncomingOfferPayload,
  Peer,
  PeerId,
  RoomId,
  RoomState,
  SessionDescription,
  TransferOffer,
} from '@webdrop/shared';
import { MAX_FILES_PER_OFFER } from '@webdrop/shared/firestore';
import { uuidV4 } from '../device';
import type { ConnectionPath, CreatePeer } from '../peer';
import { type SignallingClient, TURN_TIMEOUT_MS } from '../signaling.client';
import {
  createReceiver,
  createSender,
  sizeOf,
  type Channel,
  type ReceiverEvents,
  type SourceFile,
  type TransferEvents,
  type TransferOutcome,
} from './transfer';

export const OFFER_TTL_MS = 60_000;
/** Descriptions exchanged but no channel: the other side cancelled (CO-9). */
export const OPEN_TIMEOUT_MS = 5_000;
/**
 * `disconnected` is often temporary (ICE restarts), so give it a moment.
 * `failed` is final and ends the link at once.
 */
export const DISCONNECT_GRACE_MS = 2_000;
/** How long an interrupted transfer waits for the other device. */
export const RESUME_TTL_MS = 10 * 60_000;

/** Peers each signalling client is transferring with right now. */
const active = new WeakMap<SignallingClient, Set<PeerId>>();
const activeWith = (client: SignallingClient) => {
  if (!active.has(client)) active.set(client, new Set());
  return active.get(client)!;
};

export interface TransferDeps {
  client: SignallingClient;
  createPeer: CreatePeer;
  roomId: RoomId;
  iceServers?: string[];
  /** The device behind a socket id. Without it a lost channel can't resume. */
  peerOf?(peer: PeerId): Peer | undefined;
  /** A phone sending: bound what runs ahead of the receiver (see createSender). */
  paceSend?: boolean;
}

export type OutgoingFile = { name: string; mime: string } & SourceFile;

export interface IncomingTransfer {
  from: PeerId;
  offer: TransferOffer;
  accept(events: ReceiverEvents): { cancel(): void };
  decline(): void;
}

/** A peer connection to `remote` for one transfer, torn down by `finish`. */
function link(
  { client, createPeer, iceServers = [] }: TransferDeps,
  roomId: RoomId,
  remote: PeerId,
  handlers: {
    onData(data: ArrayBuffer): void;
    onOpen?(): void;
    onConnectionPath?(path: ConnectionPath): void;
    onEnd(outcome: TransferOutcome): void;
  },
) {
  const busy = activeWith(client);
  if (busy.has(remote)) {
    throw new Error('transfer: already transferring with that device');
  }
  busy.add(remote);
  let ended = false;
  let opened = false;
  let held: IceCandidate[] | undefined = [];
  let opening: ReturnType<typeof setTimeout> | undefined;
  let disconnected: ReturnType<typeof setTimeout> | undefined;
  // A failed relay or a bad candidate just isn't used; if the connection
  // can't form, the channel never opens.
  const relay = (candidate: IceCandidate) =>
    client.sendIceCandidate({ roomId, to: remote, candidate }).catch(() => {});
  const onIce = ({ from, candidate }: IncomingIcePayload) => {
    if (from === remote) peer.addIceCandidate(candidate).catch(() => {});
  };
  // REQ-21: the server drops a vanished device within ~4 s (heartbeat).
  // Once the channel is open only its close counts: a socket blip there
  // (reconnect, new socket id) says nothing about the data channel.
  const onPeers = ({ peers }: RoomState) => {
    if (!opened && !peers.some(p => p.id === remote)) finish('CHANNEL_LOST');
  };

  const peer = createPeer({
    peerId: remote,
    iceServers,
    getTurnIceServers: () => client.getTurnIceServers(),
    handlers: {
      onConnectionPath: handlers.onConnectionPath,
      onIceCandidate: c => (held ? held.push(c) : relay(c)),
      onOpen() {
        opened = true;
        clearTimeout(opening);
        clearTimeout(disconnected);
        disconnected = undefined;
        handlers.onOpen?.();
      },
      onConnectionStateChange(state) {
        if (ended) return;
        // `failed` is final; `disconnected` can still recover, so wait.
        if (state === 'failed' || state === 'closed') {
          finish('CHANNEL_LOST');
        } else if (state === 'disconnected') {
          disconnected ??= setTimeout(
            () => finish('CHANNEL_LOST'),
            DISCONNECT_GRACE_MS,
          );
        } else if (state === 'connected') {
          clearTimeout(disconnected);
          disconnected = undefined;
        }
      },
      onData: handlers.onData,
      onClose() {
        peer.close();
        finish('CHANNEL_LOST');
      },
    },
  });
  client.socket.on('signal:ice-candidate', onIce);
  client.socket.on('room:peers', onPeers);

  /**
   * `keepOpen`: our last frame (`done`, `cancel`) is still buffered and
   * closing drops it; the other side closes once it reads it, else we do
   * after OPEN_TIMEOUT_MS. shortcut: a buffer slower than that to drain
   * (~1 MB over a slow relay) still loses it; wait on bufferedAmount if so.
   */
  function finish(outcome: TransferOutcome, keepOpen = false) {
    if (ended) return;
    ended = true;
    clearTimeout(opening);
    clearTimeout(disconnected);
    busy.delete(remote);
    client.socket.off('signal:ice-candidate', onIce);
    client.socket.off('room:peers', onPeers);
    if (keepOpen && opened) setTimeout(() => peer.close(), OPEN_TIMEOUT_MS);
    else peer.close();
    handlers.onEnd(outcome);
  }

  return {
    peer,
    finish,
    /** Descriptions exchanged: send the held candidates, relay the rest. */
    releaseIce() {
      held?.forEach(relay);
      held = undefined;
      opening = setTimeout(() => finish('CHANNEL_LOST'), OPEN_TIMEOUT_MS);
    },
  };
}

/** The engine's channel: whichever connection is up, or none. */
function current(get: () => ReturnType<typeof link> | undefined): Channel {
  return {
    send(data) {
      const conn = get();
      if (!conn) throw new Error('transfer: interrupted');
      conn.peer.send(data);
    },
    get bufferedAmount() {
      return get()?.peer.bufferedAmount ?? 0;
    },
    drained: () => get()?.peer.drained() ?? Promise.resolve(),
  };
}

export function sendFiles(
  deps: TransferDeps,
  to: PeerId,
  files: OutgoingFile[],
  events: TransferEvents,
): { offer: TransferOffer; cancel(): void; resume(): void } {
  // The cloud's transfer record holds at most this many (Security Rules).
  if (files.length > MAX_FILES_PER_OFFER) {
    throw new Error(`Send at most ${MAX_FILES_PER_OFFER} files at a time`);
  }
  const { client, roomId } = deps;
  const withIds = files.map(f => ({ ...f, fileId: uuidV4() }));
  const offer: TransferOffer = {
    offerId: uuidV4(),
    files: withIds.map(f => ({
      fileId: f.fileId,
      name: f.name,
      mime: f.mime,
      size: sizeOf(f),
    })),
    totalBytes: files.reduce((sum, f) => sum + sizeOf(f), 0),
    expiresAt: Date.now() + OFFER_TTL_MS,
  };
  const device = deps.peerOf?.(to)?.deviceUuid;
  let target = to;
  let conn: ReturnType<typeof link> | undefined;
  let opened = false; // a channel opened once: losing it now interrupts
  let ended = false;
  let hold: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let cancelling = false; // ours: the frame must reach the other side

  const sender = createSender(
    current(() => conn),
    withIds,
    {
      onProgress: events.onProgress,
      onHashes: events.onHashes,
      onEnd: outcome =>
        conn ? conn.finish(outcome, cancelling) : end(outcome),
    },
    deps.paceSend,
  );

  function end(outcome: TransferOutcome) {
    if (ended) return;
    ended = true;
    clearTimeout(hold);
    clearTimeout(retry);
    client.socket.off('room:peers', onPeers);
    conn?.finish(outcome); // the hold can end it mid-attempt
    events.onEnd(outcome);
  }

  /** One connection: offer, answer, ICE, channel. Throws if `target` is busy. */
  function attempt() {
    const remote = target;
    const resuming = opened;
    const onAnswer = ({ from, description }: IncomingAnswerPayload) => {
      if (from !== remote) return;
      clearTimeout(expiry);
      client.socket.off('signal:answer', onAnswer);
      if (description.type === 'rollback') return c.finish('declined');
      c.peer
        .setRemoteDescription(description)
        .then(c.releaseIce, () => c.finish('CHANNEL_LOST'));
    };
    const c = link(deps, roomId, remote, {
      onData: d => sender.receive(d),
      onConnectionPath: events.onConnectionPath,
      // Data starts with the receiver's `resume` (where it is, 0 at first).
      onOpen() {
        opened = true;
        clearTimeout(hold);
        hold = undefined;
      },
      onEnd(outcome) {
        clearTimeout(expiry);
        client.socket.off('signal:answer', onAnswer);
        if (ended) return;
        if (outcome === 'CHANNEL_LOST' && opened && device) {
          conn = undefined;
          interrupt();
        } else end(outcome);
      },
    });
    conn = c;
    // Unanswered (lost, or never decided): give the pair back. A resume
    // is answered without a person, so it gets the open timeout plus both
    // sides' TURN requests (each peer asks before its offer or answer).
    const expiry = setTimeout(
      () => c.finish(resuming ? 'CHANNEL_LOST' : 'expired'),
      resuming ? OPEN_TIMEOUT_MS + 2 * TURN_TIMEOUT_MS : OFFER_TTL_MS,
    );
    client.socket.on('signal:answer', onAnswer);
    c.peer
      .createOffer()
      .then(description =>
        client.sendOffer({
          roomId,
          to: remote,
          description,
          offer: resuming
            ? { ...offer, expiresAt: Date.now() + OFFER_TTL_MS }
            : offer,
        }),
      )
      .catch(() => c.finish('CHANNEL_LOST'));
  }

  function interrupt() {
    events.onInterrupted?.();
    hold ??= setTimeout(() => end('CHANNEL_LOST'), RESUME_TTL_MS);
    retry = setTimeout(resume, OPEN_TIMEOUT_MS);
  }

  /** Tries again if the device is in the room; else checks back later. */
  function resume() {
    clearTimeout(retry);
    if (ended || conn || !opened) return;
    if (deps.peerOf?.(target)?.deviceUuid !== device) {
      retry = setTimeout(resume, OPEN_TIMEOUT_MS);
      return;
    }
    tryAttempt();
  }
  function tryAttempt() {
    try {
      attempt();
    } catch {
      retry = setTimeout(resume, OPEN_TIMEOUT_MS); // that device is busy
    }
  }
  // The device is back, maybe on a new socket id: resume right away.
  const onPeers = ({ peers }: RoomState) => {
    const back = peers.find(p => p.deviceUuid === device);
    if (!back || ended) return;
    target = back.id; // even while the old link is up: it may be dead
    if (conn || !opened) return;
    clearTimeout(retry);
    tryAttempt();
  };

  attempt();
  if (device) client.socket.on('room:peers', onPeers);
  return {
    offer,
    cancel() {
      cancelling = true;
      sender.cancel();
    },
    resume,
  };
}

/** Calls `handler` for each transfer offered to us; returns the unsubscribe. */
export function onIncomingTransfer(
  deps: TransferDeps,
  handler: (transfer: IncomingTransfer) => void,
): () => void {
  const { client } = deps;
  // Accepted transfers by offerId: their sender's re-offer resumes them.
  const sessions = new Map<
    string,
    (from: PeerId, description: SessionDescription) => void
  >();
  // shortcut: one id per offer for the listener's life (tiny). A repeat
  // that isn't a live session (ended, never answered, or offered before a
  // reload) is the sender retrying: decline it rather than ask again.
  const seen = new Set<string>();
  const listener = ({
    roomId,
    from,
    description,
    offer,
  }: IncomingOfferPayload) => {
    if (!offer) return;
    const { offerId } = offer;
    const decline = () =>
      void client
        .sendAnswer({
          roomId,
          to: from,
          description: { type: 'rollback', sdp: '' },
        })
        .catch(() => {});
    const resume = sessions.get(offerId);
    if (resume) return resume(from, description);
    if (seen.has(offerId)) return decline();
    seen.add(offerId);
    if (activeWith(client).has(from)) return decline();

    handler({
      from,
      offer,
      decline,
      accept(events) {
        // CO-5: only an unexpired offer can be accepted.
        if (Date.now() > offer.expiresAt) {
          decline();
          events.onEnd('expired');
          return { cancel() {} };
        }
        const device = deps.peerOf?.(from)?.deviceUuid;
        let conn: ReturnType<typeof link> | undefined;
        let opened = false;
        let ended = false;
        let hold: ReturnType<typeof setTimeout> | undefined;
        let cancelling = false;

        const receiver = createReceiver(
          current(() => conn),
          offer,
          {
            ...events,
            // Kept open for its last frame (`done` / `error` / `cancel`):
            // the sender closes once it reads it.
            onEnd: outcome =>
              conn
                ? conn.finish(
                    outcome,
                    outcome === 'done' ||
                      outcome === 'HASH_MISMATCH' ||
                      cancelling,
                  )
                : end(outcome),
          },
        );
        function end(outcome: TransferOutcome) {
          if (ended) return;
          ended = true;
          clearTimeout(hold);
          sessions.delete(offerId);
          conn?.finish(outcome); // the hold can end it mid-attempt
          events.onEnd(outcome);
        }
        function attempt(remote: PeerId, offered: SessionDescription) {
          const c = link(deps, roomId, remote, {
            onData: d => receiver.receive(d),
            onConnectionPath: events.onConnectionPath,
            onOpen() {
              opened = true;
              clearTimeout(hold);
              hold = undefined;
              receiver.resume();
            },
            onEnd(outcome) {
              if (ended) return;
              if (outcome === 'CHANNEL_LOST' && opened && device) {
                conn = undefined;
                interrupt();
              } else end(outcome);
            },
          });
          conn = c;
          c.peer
            .createAnswer(offered)
            .then(answer =>
              client.sendAnswer({ roomId, to: remote, description: answer }),
            )
            .then(c.releaseIce, () => c.finish('CHANNEL_LOST'));
        }
        function interrupt() {
          events.onInterrupted?.();
          hold ??= setTimeout(() => end('CHANNEL_LOST'), RESUME_TTL_MS);
        }

        attempt(from, description);
        sessions.set(offerId, (sender, offered) => {
          // Only the device that started it (the sender checks our token).
          if (!device || deps.peerOf?.(sender)?.deviceUuid !== device) return;
          // It saw the channel go before we did: ours is dead too.
          conn?.finish('CHANNEL_LOST');
          if (ended) return;
          try {
            attempt(sender, offered);
          } catch {
            // Busy with that device: its next re-offer tries again.
          }
        });
        return {
          cancel() {
            cancelling = true;
            receiver.cancel();
          },
        };
      },
    });
  };
  client.socket.on('signal:offer', listener);
  return () => void client.socket.off('signal:offer', listener);
}
