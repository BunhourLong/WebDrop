/**
 * PIN pairing logic. Pure — no socket.io imports, unit-testable standalone.
 *
 * PINs are generated with node:crypto (never Math.random), bound to one
 * (sender, receiver) pair, stored with a TTL from env.PIN_TTL_MS, and are
 * single-use: redeeming one deletes it.
 */
import { randomInt } from 'node:crypto';
import type { PeerId, Pin, PinIssuedPayload, RoomId } from '@shared/events';
import { env } from '../config/env.js';
import { store } from '../store/memory.store.js';
import type { PinRecord } from '../store/memory.store.js';
import { isPeerInRoom, RoomError } from './room.service.js';

/**
 * NO_PIN: nothing to redeem (never issued, used, or a side left). The handler
 * acks it as PIN_INVALID but must not notify `from`, who may be anyone.
 */
export type RedeemPinResult =
  | { ok: true }
  | { ok: false; reason: 'PIN_INVALID'; attemptsLeft: number }
  | { ok: false; reason: 'PIN_EXPIRED' }
  | { ok: false; reason: 'NO_PIN' };

const PIN_DIGITS = 4;
/** Wrong tries before a PIN is dropped (REQ-19). */
const PIN_ATTEMPTS = 5;

/**
 * 4-digit PIN from a CSPRNG. Uses node:crypto.randomInt for a uniform
 * distribution — modulo on random bytes would be biased.
 */
export function generatePin(): Pin {
  return String(randomInt(0, 10 ** PIN_DIGITS)).padStart(PIN_DIGITS, '0');
}

/** The room `from` and `to` are both in; throws RoomError if there's none. */
export function sharedRoom(from: PeerId, to: PeerId): RoomId {
  const roomId = store.findRoomIdByPeer(from);
  if (!roomId) throw new RoomError('NOT_IN_ROOM', 'You are not in a room');
  if (to === from || !isPeerInRoom(roomId, to)) {
    throw new RoomError('PEER_NOT_FOUND', 'That device is not in your room');
  }
  return roomId;
}

/**
 * Issues a PIN bound to (from, to), replacing any live one for that pair.
 * Throws RoomError unless both are in the same room.
 */
export function issuePin(
  from: PeerId,
  to: PeerId,
  now = Date.now(),
): PinIssuedPayload {
  const roomId = sharedRoom(from, to);

  const record = {
    from,
    to,
    pin: generatePin(),
    roomId,
    expiresAt: now + env.PIN_TTL_MS,
    attemptsLeft: PIN_ATTEMPTS,
  };
  store.savePin(record);
  return { pin: record.pin, expiresAt: record.expiresAt };
}

/** `to` redeems the PIN `from` issued. Single use; 5 wrong tries drop it. */
export function redeemPin(
  from: PeerId,
  to: PeerId,
  pin: Pin,
  now = Date.now(),
): RedeemPinResult {
  const record = store.getPin(from, to);
  // None issued, already used, or a side has left the room since.
  if (
    !record ||
    !isPeerInRoom(record.roomId, from) ||
    !isPeerInRoom(record.roomId, to)
  ) {
    store.deletePin(from, to);
    return { ok: false, reason: 'NO_PIN' };
  }
  if (record.expiresAt <= now) {
    store.deletePin(from, to);
    return { ok: false, reason: 'PIN_EXPIRED' };
  }
  if (record.pin !== pin) {
    const attemptsLeft = record.attemptsLeft - 1;
    if (attemptsLeft === 0) store.deletePin(from, to);
    else store.savePin({ ...record, attemptsLeft });
    return { ok: false, reason: 'PIN_INVALID', attemptsLeft };
  }

  store.deletePin(from, to);
  return { ok: true };
}

/**
 * Either side ends the pairing with `peer` (sender cancels, receiver
 * declines). True if a PIN between them was dropped, i.e. there is someone to
 * tell; false means `peer` was never pairing with `me`.
 */
export function cancelPairing(me: PeerId, peer: PeerId): boolean {
  const live = store.getPin(me, peer) ?? store.getPin(peer, me);
  store.deletePin(me, peer);
  store.deletePin(peer, me);
  return live !== undefined;
}

/** On leave/disconnect: drops the peer's PINs, returns who was pairing. */
export function dropPinsOf(peerId: PeerId): PeerId[] {
  return store
    .deletePinsOf(peerId)
    .map((record) => (record.from === peerId ? record.to : record.from));
}

/** Sweeps expired PINs out of the cache; returns the dropped ones. */
export function purgeExpiredPins(now = Date.now()): PinRecord[] {
  return store.deleteExpiredPins(now);
}
