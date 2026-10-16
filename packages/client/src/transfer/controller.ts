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
 */
import type {
  IceCandidate,
  IncomingAnswerPayload,
  IncomingIcePayload,
  IncomingOfferPayload,
  PeerId,
  RoomId,
  RoomState,
  TransferOffer,
} from '@webdrop/shared';
import { MAX_FILES_PER_OFFER } from '@webdrop/shared/firestore';
import { uuidV4 } from '../device';
import type { CreatePeer } from '../peer';
import type { SignallingClient } from '../signaling.client';
import {
  createReceiver,
  createSender,
  type OfferedFile,
  type TransferEvents,
  type TransferOutcome,
} from './transfer';

export const OFFER_TTL_MS = 60_000;
/** Descriptions exchanged but no channel: the other side cancelled (CO-9). */
export const OPEN_TIMEOUT_MS = 5_000;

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
}

export interface OutgoingFile {
  name: string;
  mime: string;
  data: ArrayBuffer;
}

export interface IncomingTransfer {
  from: PeerId;
  offer: TransferOffer;
  accept(
    events: TransferEvents & {
      onFile(file: OfferedFile, data: ArrayBuffer): void;
    },
  ): { cancel(): void };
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
    onEnd(outcome: TransferOutcome): void;
  },
) {
  const busy = activeWith(client);
  if (busy.has(remote)) {
    throw new Error('transfer: already transferring with that device');
  }
  busy.add(remote);
  let ended = false;
  let held: IceCandidate[] | undefined = [];
  let opening: ReturnType<typeof setTimeout> | undefined;
  // A failed relay or a bad candidate just isn't used; if the connection
  // can't form, the channel never opens.
  const relay = (candidate: IceCandidate) =>
    client.sendIceCandidate({ roomId, to: remote, candidate }).catch(() => {});
  const onIce = ({ from, candidate }: IncomingIcePayload) => {
    if (from === remote) peer.addIceCandidate(candidate).catch(() => {});
  };
  // REQ-21: the server drops a vanished device within ~4 s (heartbeat).
  const onPeers = ({ peers }: RoomState) => {
    if (!peers.some(p => p.id === remote)) finish('CHANNEL_LOST');
  };

  const peer = createPeer({
    peerId: remote,
    iceServers,
    handlers: {
      onIceCandidate: c => (held ? held.push(c) : relay(c)),
      onOpen() {
        clearTimeout(opening);
        handlers.onOpen?.();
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

  /** `keepOpen`: the receiver's last `done` must reach the sender, who closes. */
  function finish(outcome: TransferOutcome, keepOpen = false) {
    if (ended) return;
    ended = true;
    clearTimeout(opening);
    busy.delete(remote);
    client.socket.off('signal:ice-candidate', onIce);
    client.socket.off('room:peers', onPeers);
    if (!keepOpen) peer.close();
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

export function sendFiles(
  deps: TransferDeps,
  to: PeerId,
  files: OutgoingFile[],
  events: TransferEvents,
): { offer: TransferOffer; cancel(): void } {
  // The cloud's transfer record holds at most this many (Security Rules).
  if (files.length > MAX_FILES_PER_OFFER) {
    throw new Error(`Send at most ${MAX_FILES_PER_OFFER} files at a time`);
  }
  const { client, roomId } = deps;
  const withIds = files.map(f => ({ ...f, fileId: uuidV4() }));
  const offer: TransferOffer = {
    offerId: uuidV4(),
    files: withIds.map(({ fileId, name, mime, data }) => ({
      fileId,
      name,
      mime,
      size: data.byteLength,
    })),
    totalBytes: files.reduce((sum, f) => sum + f.data.byteLength, 0),
    expiresAt: Date.now() + OFFER_TTL_MS,
  };

  const onAnswer = ({ from, description }: IncomingAnswerPayload) => {
    if (from !== to) return;
    clearTimeout(expiry);
    client.socket.off('signal:answer', onAnswer);
    if (description.type === 'rollback') return finish('declined');
    peer
      .setRemoteDescription(description)
      .then(releaseIce, () => finish('CHANNEL_LOST'));
  };
  const { peer, finish, releaseIce } = link(deps, roomId, to, {
    onData: d => sender.receive(d),
    onOpen: () => void sender.start(),
    onEnd(outcome) {
      clearTimeout(expiry);
      client.socket.off('signal:answer', onAnswer);
      events.onEnd(outcome);
    },
  });
  const sender = createSender(peer, withIds, {
    onProgress: events.onProgress,
    onHashes: events.onHashes,
    onEnd: finish,
  });

  // Unanswered (lost, or never decided): give the pair back.
  const expiry = setTimeout(() => finish('expired'), OFFER_TTL_MS);
  client.socket.on('signal:answer', onAnswer);
  peer
    .createOffer()
    .then(description => client.sendOffer({ roomId, to, description, offer }))
    .catch(() => finish('CHANNEL_LOST'));
  return { offer, cancel: () => sender.cancel() };
}

/** Calls `handler` for each transfer offered to us; returns the unsubscribe. */
export function onIncomingTransfer(
  deps: TransferDeps,
  handler: (transfer: IncomingTransfer) => void,
): () => void {
  const { client } = deps;
  const listener = ({
    roomId,
    from,
    description,
    offer,
  }: IncomingOfferPayload) => {
    if (!offer) return;
    const decline = () =>
      void client
        .sendAnswer({
          roomId,
          to: from,
          description: { type: 'rollback', sdp: '' },
        })
        .catch(() => {});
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
        const { peer, finish, releaseIce } = link(deps, roomId, from, {
          onData: d => receiver.receive(d),
          onEnd: events.onEnd,
        });
        const receiver = createReceiver(peer, offer, {
          ...events,
          onEnd: outcome => finish(outcome, outcome === 'done'),
        });
        peer
          .createAnswer(description)
          .then(answer =>
            client.sendAnswer({ roomId, to: from, description: answer }),
          )
          .then(releaseIce, () => finish('CHANNEL_LOST'));
        return { cancel: () => receiver.cancel() };
      },
    });
  };
  client.socket.on('signal:offer', listener);
  return () => void client.socket.off('signal:offer', listener);
}
