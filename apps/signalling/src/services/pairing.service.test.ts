import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../config/env.js';
import * as pairing from './pairing.service.js';
import * as rooms from './room.service.js';

// The services use the process-wide store, so every test uses fresh ids.
let n = 0;
const join = (roomKey: string) => {
  const peerId = `pp${++n}`;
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
const pair = () => {
  const roomKey = `proom${++n}`;
  return [join(roomKey), join(roomKey), roomKey] as const;
};
const wrong = (pin: string) => (pin === '0000' ? '0001' : '0000');
const noPin = { ok: false, reason: 'NO_PIN' };
const code = (c: string) => (e: unknown) =>
  e instanceof rooms.RoomError && e.code === c;

test('U2.1 generatePin: 10,000 draws, always 4 digits, uniform first digit', () => {
  const draws = 10_000;
  const firstDigits = new Array<number>(10).fill(0);
  const seen = new Set<string>();
  for (let i = 0; i < draws; i++) {
    const pin = pairing.generatePin();
    assert.match(pin, /^\d{4}$/);
    firstDigits[Number(pin[0])]++;
    seen.add(pin);
  }
  // Uniform: each first digit ~1,000. Chi-square with 9 degrees of freedom;
  // 33.72 is the p = 0.0001 critical value, so a fair generator fails this
  // about once in 10,000 runs, while a biased one (e.g. modulo) fails often.
  const expected = draws / 10;
  const chiSquare = firstDigits.reduce(
    (sum, n) => sum + (n - expected) ** 2 / expected,
    0,
  );
  assert.ok(chiSquare < 33.72, `first digits ${firstDigits} (χ² ${chiSquare})`);
  // Leading zeros are kept ("0042"), and draws aren't stuck on a few values.
  assert.ok(firstDigits[0] > 0);
  assert.ok(seen.size > 6000, `only ${seen.size} distinct PINs`);
});

test('issuePin: both must be in the same room', () => {
  const [a] = pair();
  const [c] = pair();
  assert.throws(() => pairing.issuePin('nobody', a), code('NOT_IN_ROOM'));
  assert.throws(() => pairing.issuePin(a, c), code('PEER_NOT_FOUND'));
  assert.throws(() => pairing.issuePin(a, a), code('PEER_NOT_FOUND'));
});

test('redeemPin: single use, bound to the pair', () => {
  const [a, b, roomKey] = pair();
  const c = join(roomKey);
  const { pin, expiresAt } = pairing.issuePin(a, b, 1000);
  assert.equal(expiresAt, 1000 + env.PIN_TTL_MS);

  // U2.6: another receiver, or the reverse direction, has no PIN to redeem,
  // and their tries don't use up the real receiver's.
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(pairing.redeemPin(a, c, wrong(pin), 1000), noPin);
  }
  assert.deepEqual(pairing.redeemPin(b, a, pin, 1000), noPin);
  assert.deepEqual(pairing.redeemPin(a, b, wrong(pin), 1000), {
    ok: false,
    reason: 'PIN_INVALID',
    attemptsLeft: 4,
  });

  assert.deepEqual(pairing.redeemPin(a, b, pin, 1000), { ok: true });
  assert.deepEqual(pairing.redeemPin(a, b, pin, 1000), noPin); // used up
});

test('redeemPin: expires at expiresAt', () => {
  const [a, b] = pair();
  const { pin, expiresAt } = pairing.issuePin(a, b, 0);
  assert.deepEqual(pairing.redeemPin(a, b, pin, expiresAt), {
    ok: false,
    reason: 'PIN_EXPIRED',
  });
  assert.deepEqual(pairing.redeemPin(a, b, pin, 0), noPin); // dropped
});

test('redeemPin: 5 wrong tries drop the PIN', () => {
  const [a, b] = pair();
  const { pin } = pairing.issuePin(a, b, 0);
  for (const left of [4, 3, 2, 1, 0]) {
    assert.deepEqual(pairing.redeemPin(a, b, wrong(pin), 0), {
      ok: false,
      reason: 'PIN_INVALID',
      attemptsLeft: left,
    });
  }
  // Even the right PIN is gone now.
  assert.deepEqual(pairing.redeemPin(a, b, pin, 0), noPin);
});

test('issuePin replaces the live PIN for the pair and resets tries', () => {
  const [a, b] = pair();
  const first = pairing.issuePin(a, b, 0);
  pairing.redeemPin(a, b, wrong(first.pin), 0);
  const second = pairing.issuePin(a, b, 0);
  assert.deepEqual(pairing.redeemPin(a, b, wrong(second.pin), 0), {
    ok: false,
    reason: 'PIN_INVALID',
    attemptsLeft: 4,
  });
  if (first.pin !== second.pin) {
    assert.equal(pairing.redeemPin(a, b, first.pin, 0).ok, false);
  }
  assert.deepEqual(pairing.redeemPin(a, b, second.pin, 0), { ok: true });
});

test('redeemPin: invalid once the sender has left the room', () => {
  const [a, b] = pair();
  const { pin } = pairing.issuePin(a, b, 0);
  rooms.leaveRoom(a);
  assert.deepEqual(pairing.redeemPin(a, b, pin, 0), noPin);
});

test('cancelPairing: either side, both directions, false for strangers', () => {
  const [a, b, roomKey] = pair();
  const c = join(roomKey);
  const { pin } = pairing.issuePin(a, b, 0);
  assert.equal(pairing.cancelPairing(a, c), false); // c was never pairing
  assert.equal(pairing.cancelPairing(b, a), true); // receiver declines
  assert.deepEqual(pairing.redeemPin(a, b, pin, 0), noPin);
  assert.equal(pairing.cancelPairing(b, a), false); // already gone

  pairing.issuePin(a, b, 0);
  assert.equal(pairing.cancelPairing(a, b), true); // sender cancels
});

test('dropPinsOf returns everyone the peer was pairing with', () => {
  const [a, b, roomKey] = pair();
  const c = join(roomKey);
  const d = join(roomKey);
  pairing.issuePin(a, b, 0);
  pairing.issuePin(c, a, 0);
  pairing.issuePin(c, d, 0);
  assert.deepEqual(pairing.dropPinsOf(a).sort(), [b, c].sort());
  assert.deepEqual(pairing.dropPinsOf(a), []);
  assert.equal(pairing.cancelPairing(c, d), true); // untouched
});

test('purgeExpiredPins drops only expired PINs', () => {
  const [a, b] = pair();
  const [c, d] = pair();
  pairing.purgeExpiredPins(Number.MAX_SAFE_INTEGER); // clear other tests' PINs
  const old = pairing.issuePin(a, b, 0);
  const live = pairing.issuePin(c, d, 10_000);
  const dropped = pairing.purgeExpiredPins(old.expiresAt);
  assert.deepEqual(
    dropped.map((r) => [r.from, r.to]),
    [[a, b]],
  );
  assert.deepEqual(pairing.redeemPin(a, b, old.pin, 0), noPin);
  assert.deepEqual(pairing.redeemPin(c, d, live.pin, 10_000), { ok: true });
});
