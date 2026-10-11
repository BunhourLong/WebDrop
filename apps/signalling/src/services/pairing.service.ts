/**
 * PIN pairing logic. Pure — no socket.io imports, unit-testable standalone.
 *
 * PINs are generated with node:crypto (never Math.random), bound to one
 * (sender, receiver) pair, stored with a TTL from env.PIN_TTL_MS, and are
 * single-use: redeeming one deletes it.
 *
 * Stub bodies; signatures are final.
 */
import { randomInt } from 'node:crypto';
import type { PeerId, Pin, PinIssuedPayload } from '@shared/events';
import { env } from '../config/env.js';
import { store } from '../store/memory.store.js';

export type RedeemPinResult =
  | { ok: true }
  | { ok: false; reason: 'PIN_INVALID'; attemptsLeft: number }
  | { ok: false; reason: 'PIN_EXPIRED' };

void randomInt;
void env;
void store;

/**
 * 4-digit PIN from a CSPRNG. Uses node:crypto.randomInt for a uniform
 * distribution — modulo on random bytes would be biased.
 */
export function generatePin(): Pin {
  throw new Error('pairing.service.generatePin: not implemented');
}

/**
 * Issues a PIN bound to (from, to), replacing any live one for that pair.
 * Throws RoomError unless both are in the same room.
 */
export function issuePin(_from: PeerId, _to: PeerId): PinIssuedPayload {
  throw new Error('pairing.service.issuePin: not implemented');
}

/** `to` redeems the PIN `from` issued. Single use; 5 wrong tries drop it. */
export function redeemPin(
  _from: PeerId,
  _to: PeerId,
  _pin: Pin,
  _now?: number,
): RedeemPinResult {
  throw new Error('pairing.service.redeemPin: not implemented');
}

/** Sweeps expired PINs out of the cache; returns how many were dropped. */
export function purgeExpiredPins(_now?: number): number {
  throw new Error('pairing.service.purgeExpiredPins: not implemented');
}
