/**
 * PIN pairing logic. Pure — no socket.io imports, unit-testable standalone.
 *
 * PINs are generated with node:crypto (never Math.random), stored with a TTL
 * from env.PIN_TTL_MS, and are single-use: redeeming one deletes it.
 *
 * Stub bodies; signatures are final.
 */
import { randomInt } from 'node:crypto';
import type { Pin, RoomId } from '@shared/events';
import { env } from '../config/env.js';
import { store } from '../store/memory.store.js';

export interface IssuedPin {
  pin: Pin;
  roomId: RoomId;
  expiresAt: number;
}

export type VerifyPinResult =
  | { ok: true; roomId: RoomId }
  | { ok: false; reason: 'PIN_INVALID' | 'PIN_EXPIRED' };

void randomInt;
void env;
void store;

/**
 * 6-digit PIN from a CSPRNG. Uses node:crypto.randomInt for a uniform
 * distribution — modulo on random bytes would be biased.
 */
export function generatePin(): Pin {
  throw new Error('pairing.service.generatePin: not implemented');
}

/** Issues a PIN for a room and caches it until now + PIN_TTL_MS. */
export function issuePin(_roomId: RoomId): IssuedPin {
  throw new Error('pairing.service.issuePin: not implemented');
}

/** Checks a PIN without consuming it. */
export function verifyPin(_pin: Pin, _now?: number): VerifyPinResult {
  throw new Error('pairing.service.verifyPin: not implemented');
}

/** Verifies and consumes a PIN — single use. */
export function redeemPin(_pin: Pin, _now?: number): VerifyPinResult {
  throw new Error('pairing.service.redeemPin: not implemented');
}

/** Sweeps expired PINs out of the cache; returns how many were dropped. */
export function purgeExpiredPins(_now?: number): number {
  throw new Error('pairing.service.purgeExpiredPins: not implemented');
}
