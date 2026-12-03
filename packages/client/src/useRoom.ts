import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SCHEMA_VERSION,
  type JoinRoomPayload,
  type PairingFailedPayload,
  type Peer,
  type PeerId,
  type RoomId,
  type Pin,
} from '@webdrop/shared';
import {
  createSignallingClient,
  SignallingError,
  type SignallingClient,
} from './signaling.client';
import { saveDeviceLabel, uuidV4 } from './device';
import { addHistory, type HistoryEntry } from './history';
import type { RoomHooks } from './cloud';
import type { Storage } from './storage';
import {
  isTrusted,
  loadTrusted,
  onTrustedChange,
  removeTrusted,
  touchTrusted,
  trustPeer,
} from './trusted';

/** A joined room's connection: what the transfer controller needs. */
export type RoomLink = { client: SignallingClient; roomId: RoomId };

/** Who this device says it is on `room:join`. */
export type Device = Omit<JoinRoomPayload, 'schemaVersion'>;

/** The one pairing on screen (UC-2); `peer` is the other side's socket id. */
export type Pairing =
  | { step: 'showing'; peer: PeerId; pin: Pin; expiresAt: number }
  | { step: 'entering'; peer: PeerId; attemptsLeft?: number }
  | { step: 'paired'; peer: PeerId }
  | { step: 'failed'; peer: PeerId; reason: PairingFailedPayload['reason'] };

/** Why a pairing with `label` ended, as one sentence for the screen. */
export function pairingFailedText(
  reason: PairingFailedPayload['reason'],
  label: string,
): string {
  const text = {
    expired: 'The PIN expired.',
    attempts: 'Too many wrong PINs.',
    cancelled: `${label} cancelled.`,
    left: `${label} left the network.`,
  } satisfies Record<typeof reason, string>;
  return text[reason];
}

/**
 * Joins the network room on mount and keeps the peer list live; leaves on
 * unmount. Also runs PIN pairing, saves paired peers to `storage` and logs
 * every pairing's outcome to its history.
 * `device` and `storage` must be stable (module constants): a new object
 * reconnects. `hooks` (optional, e.g. `cloud.roomHooks`) hear about new
 * trusted peers and renames; they may change between renders.
 */
export function useRoom(
  url: string,
  device: Device,
  storage: Storage,
  hooks?: RoomHooks,
) {
  const [peers, setPeers] = useState<Peer[]>([]);
  const [selfId, setSelfId] = useState<string>();
  const [error, setError] = useState<string>();
  // ponytail: one pairing at a time, the newest wins; a replaced one times
  // out on the other side (60 s). Queue requests if that bites.
  const [pairing, setPairing] = useState<Pairing>();
  const [trusted, setTrusted] = useState(() => loadTrusted(storage));
  const clientRef = useRef<SignallingClient>(null);
  // The joined connection, for transfers (sendFiles / onIncomingTransfer).
  const [link, setLink] = useState<RoomLink>();
  // Every peer seen this session by socket id: a pairing's peer may have left
  // the room by the time its outcome lands.
  const seenRef = useRef(new Map<PeerId, Peer>());
  const prevPairingRef = useRef<Pairing>(undefined);
  const hooksRef = useRef(hooks);
  hooksRef.current = hooks;
  // The label as last renamed here: a refresh re-joins with it, not the
  // mount-time device.label. A new device starts over from its own label.
  const labelRef = useRef(device.label);
  useEffect(() => {
    labelRef.current = device.label;
  }, [device]);

  // The room as last pushed, and the devices in it told we don't trust them
  // (by socket id: a device that reconnects is told again).
  const peersRef = useRef<Peer[]>([]);
  const toldRef = useRef(new Set<PeerId>());

  /**
   * UC-9: tells each device in the room we don't trust, once, so one that
   * still trusts us (removed here, in Settings, or while it was away) drops
   * us too and stops offering a send.
   */
  // ponytail: strangers in the room are told too (one message each per
  // socket); keep a list of removed devices if a busy room makes that noisy.
  const tellUntrusted = useCallback(() => {
    const trusted = loadTrusted(storage);
    for (const p of peersRef.current) {
      if (p.deviceUuid === device.deviceUuid) continue;
      if (isTrusted(trusted, p.deviceUuid)) toldRef.current.delete(p.id);
      else if (!toldRef.current.has(p.id)) {
        toldRef.current.add(p.id);
        clientRef.current?.forgetPairing({ peer: p.id }).catch(() => {});
      }
    }
  }, [storage, device]);

  // A pairing or removal made here or elsewhere (Settings, a cloud merge)
  // shows here, and a removed device that's online is told.
  useEffect(
    () =>
      onTrustedChange(() => {
        setTrusted(loadTrusted(storage));
        tellUntrusted();
      }),
    [storage, tellUntrusted],
  );

  useEffect(() => {
    // A cleaned-up effect's join rejects on disconnect (StrictMode does this
    // on every mount); that's not an error worth showing.
    let live = true;
    const client = createSignallingClient({ url });
    clientRef.current = client;
    // Read the id on every push: a reconnect is a new socket, so a new id.
    client.socket.on('room:peers', state => {
      for (const p of state.peers) seenRef.current.set(p.id, p);
      peersRef.current = state.peers;
      tellUntrusted();
      setPeers(state.peers);
      setSelfId(client.socket.id);
      setError(undefined);
      setLink(l =>
        l?.client === client && l.roomId === state.roomKey
          ? l
          : { client, roomId: state.roomKey },
      );
    });
    client.socket.on('pairing:request', ({ from }) =>
      setPairing({ step: 'entering', peer: from }),
    );
    client.socket.on('pairing:paired', ({ peer }) => {
      setPairing({ step: 'paired', peer });
      const paired = seenRef.current.get(peer);
      if (!paired) return;
      const next = trustPeer(storage, paired);
      setTrusted(next);
      hooksRef.current?.onTrusted?.(paired.deviceUuid, next[paired.deviceUuid]);
    });
    client.socket.on('pairing:forgotten', ({ peer }) => {
      const gone = seenRef.current.get(peer);
      if (!gone || !isTrusted(loadTrusted(storage), gone.deviceUuid)) return;
      // It already dropped us: don't tell it back.
      toldRef.current.add(peer);
      setTrusted(removeTrusted(storage, gone.deviceUuid));
      hooksRef.current?.onForgotten?.(gone.deviceUuid);
    });
    // Only ends the pairing it is about, and never undoes a match.
    client.socket.on('pairing:failed', ({ peer, reason }) =>
      setPairing(p =>
        p?.peer === peer && p.step !== 'paired'
          ? { step: 'failed', peer, reason }
          : p,
      ),
    );
    client
      .joinRoom({ schemaVersion: SCHEMA_VERSION, ...device })
      .catch((e: Error) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
      clientRef.current = null;
      setLink(undefined);
      client.disconnect();
    };
  }, [url, device, storage, tellUntrusted]);

  // Logs a pairing once, when it ends: an open step (showing / entering)
  // becomes a result, or is closed here (cancel / decline). One replaced by a
  // newer pairing isn't logged.
  useEffect(() => {
    const prev = prevPairingRef.current;
    prevPairingRef.current = pairing;
    if (prev?.step !== 'showing' && prev?.step !== 'entering') return;
    const outcome = !pairing
      ? 'closed'
      : pairing.peer !== prev.peer
      ? undefined
      : pairing.step === 'paired'
      ? 'paired'
      : pairing.step === 'failed'
      ? pairing.reason
      : undefined;
    const peer = seenRef.current.get(prev.peer);
    if (!outcome || !peer) return;
    const entry: HistoryEntry = {
      kind: 'pairing',
      id: uuidV4(),
      at: Date.now(),
      deviceUuid: peer.deviceUuid,
      label: peer.label,
      platform: peer.platform,
      role: prev.step === 'showing' ? 'sender' : 'receiver',
      outcome,
    };
    addHistory(storage, entry);
    hooksRef.current?.onHistory?.(entry);
  }, [pairing, storage]);

  // The server pushes the new list to the whole room, this device included.
  const rename = useCallback(
    (label: string) => {
      clientRef.current
        ?.rename(label)
        .then(() => {
          saveDeviceLabel(storage, label);
          labelRef.current = label;
          hooksRef.current?.onRenamed?.(label);
        })
        .catch((e: Error) => setError(e.message));
    },
    [storage],
  );

  /**
   * Sender: asks the server for a PIN to show; `to` is asked to type it.
   * A trusted peer is already paired, so it gets no PIN.
   */
  const pair = useCallback(
    (to: PeerId) => {
      const target = seenRef.current.get(to);
      if (target && isTrusted(loadTrusted(storage), target.deviceUuid)) return;
      clientRef.current
        ?.createPin({ to })
        .then(issued => setPairing({ step: 'showing', peer: to, ...issued }))
        .catch((e: Error) => setError(e.message));
    },
    [storage],
  );

  /** Removes a trusted peer (UC-9): the next pairing with it needs a PIN. */
  const forget = useCallback(
    (peerUuid: string) => {
      setTrusted(removeTrusted(storage, peerUuid));
      hooksRef.current?.onForgotten?.(peerUuid);
    },
    [storage],
  );

  /** A trusted peer was just used (e.g. a transfer): updates `lastUsedAt`. */
  const markUsed = useCallback(
    (peerUuid: string) => {
      const next = touchTrusted(storage, peerUuid);
      setTrusted(next);
      if (next[peerUuid])
        hooksRef.current?.onTrusted?.(peerUuid, next[peerUuid]);
    },
    [storage],
  );

  /**
   * Re-asks the server for this room's peers (pull-to-refresh). A dropped
   * socket is reconnected first; the server treats a repeat join as a no-op
   * and pushes the current list.
   */
  const refresh = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    if (!client.socket.connected) client.socket.connect();
    try {
      await client.joinRoom({
        schemaVersion: SCHEMA_VERSION,
        ...device,
        label: labelRef.current,
      });
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [device]);

  /** Receiver: sends the PIN typed for `from`. Success arrives as `paired`. */
  const redeemPin = useCallback((from: PeerId, pin: Pin) => {
    clientRef.current?.redeemPin({ from, pin }).catch((e: Error) => {
      const pinError =
        e instanceof SignallingError &&
        (e.code === 'PIN_EXPIRED' || e.code === 'PIN_INVALID');
      if (!pinError) return setError(e.message);
      // A PIN_INVALID with 0 left also means "no PIN": used, cancelled, or a
      // side left. Either way this pairing is over.
      const next: Pairing =
        e.code === 'PIN_EXPIRED'
          ? { step: 'failed', peer: from, reason: 'expired' }
          : e.attemptsLeft
          ? { step: 'entering', peer: from, attemptsLeft: e.attemptsLeft }
          : { step: 'failed', peer: from, reason: 'attempts' };
      setPairing(p => (p?.peer === from ? next : p));
    });
  }, []);

  /**
   * Closes the pairing with `peer`: cancel (sender), decline (receiver), or
   * dismiss a result. The server only tells the other side if a PIN was live.
   */
  const closePairing = useCallback((peer: PeerId) => {
    setPairing(p => (p?.peer === peer ? undefined : p));
    clientRef.current
      ?.cancelPairing({ peer })
      .catch((e: Error) => setError(e.message));
  }, []);

  return {
    peers,
    selfId,
    error,
    link,
    rename,
    pairing,
    trusted,
    pair,
    forget,
    markUsed,
    redeemPin,
    closePairing,
    refresh,
  };
}
