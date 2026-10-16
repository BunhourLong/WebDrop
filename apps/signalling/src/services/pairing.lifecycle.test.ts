/**
 * The PairingPin lifecycle as a state machine, with an injected clock (every
 * call takes `now`). States: issued -> redeemed | expired | locked |
 * replaced | cancelled | dropped. "state" tests walk each legal transition;
 * "invalid" tests check that nothing can leave a final state.
 */
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../config/env.js';
import * as pairing from './pairing.service.js';
import * as rooms from './room.service.js';

const T0 = 1_000_000;
const TTL = env.PIN_TTL_MS;

// The services use the process-wide store, so every test uses fresh ids.
let n = 0;
const join = (roomKey: string) => {
  const peerId = `lc${++n}`;
  rooms.joinRoom({
    roomKey,
    peerId,
    deviceUuid: randomUUID(),
    label: 'Pixel',
    platform: 'android',
    clientKind: 'Android app',
  });
  return peerId;
};
/** A sender and receiver in a fresh room, with a PIN issued at T0. */
const issued = () => {
  const roomKey = `lcroom${++n}`;
  const from = join(roomKey);
  const to = join(roomKey);
  const { pin, expiresAt } = pairing.issuePin(from, to, T0);
  return { from, to, pin, expiresAt, roomKey };
};
const wrong = (pin: string) => (pin === '0000' ? '0001' : '0000');
const noPin = { ok: false, reason: 'NO_PIN' };
const expired = { ok: false, reason: 'PIN_EXPIRED' };
const invalid = (attemptsLeft: number) => ({
  ok: false,
  reason: 'PIN_INVALID',
  attemptsLeft,
});

test('state: issued lives exactly PIN_TTL_MS', () => {
  const { from, to, pin, expiresAt } = issued();
  assert.equal(expiresAt, T0 + TTL);
  assert.match(pin, /^\d{4}$/);
  assert.deepEqual(pairing.redeemPin(from, to, pin, expiresAt - 1), {
    ok: true,
  });
});

test('state: issued -> redeemed by the right PIN before expiry', () => {
  const { from, to, pin } = issued();
  assert.deepEqual(pairing.redeemPin(from, to, pin, T0 + 1), { ok: true });
});

test('state: issued -> expired at expiresAt (the boundary counts)', () => {
  const { from, to, pin, expiresAt } = issued();
  assert.deepEqual(pairing.redeemPin(from, to, pin, expiresAt), expired);
});

test('state: issued -> locked after 5 wrong tries; 4 wrong then right works', () => {
  const a = issued();
  for (const left of [4, 3, 2, 1, 0]) {
    assert.deepEqual(
      pairing.redeemPin(a.from, a.to, wrong(a.pin), T0),
      invalid(left),
    );
  }
  const b = issued();
  for (let i = 0; i < 4; i++) pairing.redeemPin(b.from, b.to, wrong(b.pin), T0);
  assert.deepEqual(pairing.redeemPin(b.from, b.to, b.pin, T0), { ok: true });
});

test('state: issued -> replaced by a re-issue: new expiry, tries reset', () => {
  const { from, to, pin } = issued();
  pairing.redeemPin(from, to, wrong(pin), T0);
  const again = pairing.issuePin(from, to, T0 + 30_000);
  assert.equal(again.expiresAt, T0 + 30_000 + TTL);
  // Alive past the first PIN's expiry, with all 5 tries back.
  const late = T0 + TTL + 1;
  assert.deepEqual(
    pairing.redeemPin(from, to, wrong(again.pin), late),
    invalid(4),
  );
  assert.deepEqual(pairing.redeemPin(from, to, again.pin, late), { ok: true });
});

test('state: issued -> cancelled by either side', () => {
  const a = issued();
  assert.equal(pairing.cancelPairing(a.from, a.to), true); // sender cancels
  assert.deepEqual(pairing.redeemPin(a.from, a.to, a.pin, T0), noPin);

  const b = issued();
  assert.equal(pairing.cancelPairing(b.to, b.from), true); // receiver declines
  assert.deepEqual(pairing.redeemPin(b.from, b.to, b.pin, T0), noPin);
});

test('state: issued -> dropped when either side leaves the room', () => {
  const a = issued();
  assert.deepEqual(pairing.dropPinsOf(a.to), [a.from]);
  assert.deepEqual(pairing.redeemPin(a.from, a.to, a.pin, T0), noPin);

  const b = issued();
  rooms.leaveRoom(b.from);
  assert.deepEqual(pairing.redeemPin(b.from, b.to, b.pin, T0), noPin);
});

test('state: the sweep drops only expired PINs and names both sides', () => {
  const old = issued();
  const fresh = pairing.issuePin(old.from, join(old.roomKey), T0 + 10_000);
  const swept = pairing.purgeExpiredPins(T0 + TTL);
  assert.ok(swept.some((r) => r.from === old.from && r.to === old.to));
  assert.ok(!swept.some((r) => r.expiresAt === fresh.expiresAt));
});

test('invalid: nothing redeems a used PIN', () => {
  const { from, to, pin } = issued();
  pairing.redeemPin(from, to, pin, T0);
  assert.deepEqual(pairing.redeemPin(from, to, pin, T0), noPin);
  assert.deepEqual(pairing.redeemPin(from, to, wrong(pin), T0), noPin);
});

test('invalid: an expired PIN is gone after the first try', () => {
  const { from, to, pin, expiresAt } = issued();
  assert.deepEqual(pairing.redeemPin(from, to, pin, expiresAt + 5), expired);
  assert.deepEqual(pairing.redeemPin(from, to, pin, T0), noPin); // clock back
});

test('invalid: expiry is checked before the digits; no try is used', () => {
  const { from, to, pin, expiresAt } = issued();
  // A wrong PIN after expiry says "expired", not "wrong, 4 left".
  assert.deepEqual(pairing.redeemPin(from, to, wrong(pin), expiresAt), expired);
});

test('invalid: a locked PIN stays locked, even for the right digits', () => {
  const { from, to, pin } = issued();
  for (let i = 0; i < 5; i++) pairing.redeemPin(from, to, wrong(pin), T0);
  assert.deepEqual(pairing.redeemPin(from, to, pin, T0), noPin);
});

test('invalid: a third device or the reverse direction cannot redeem', () => {
  const { from, to, pin, roomKey } = issued();
  const third = join(roomKey);
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(pairing.redeemPin(from, third, pin, T0), noPin);
  }
  assert.deepEqual(pairing.redeemPin(to, from, pin, T0), noPin);
  // The real pair still has every try.
  assert.deepEqual(pairing.redeemPin(from, to, wrong(pin), T0), invalid(4));
});

test('invalid: no PIN for yourself, a stranger, or another room', () => {
  const { from, roomKey } = issued();
  const elsewhere = join(`${roomKey}-other`);
  const isCode = (code: string) => (e: unknown) =>
    e instanceof rooms.RoomError && e.code === code;
  assert.throws(() => pairing.issuePin(from, from, T0), isCode('PEER_NOT_FOUND'));
  assert.throws(
    () => pairing.issuePin(from, elsewhere, T0),
    isCode('PEER_NOT_FOUND'),
  );
  assert.throws(() => pairing.issuePin('nobody', from, T0), isCode('NOT_IN_ROOM'));
});
