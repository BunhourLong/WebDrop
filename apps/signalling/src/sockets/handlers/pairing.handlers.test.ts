import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../../config/env.js';
import type { AppServer, AppSocket } from '../types.js';
import * as rooms from '../../services/room.service.js';
import {
  forgetPinRequests,
  registerPairingHandlers,
} from './pairing.handlers.js';

const join = (peerId: string, roomKey: string) =>
  rooms.joinRoom({
    roomKey,
    peerId,
    deviceUuid: randomUUID(),
    label: peerId,
    platform: 'linux',
    clientKind: 'Chrome',
  });

/** Registers the handlers on a fake socket; records what io emits. */
function connect(peerId: string) {
  const handlers = new Map<string, (payload: unknown, ack: unknown) => void>();
  const emitted: { to: string; event: string; payload: unknown }[] = [];
  const socket = {
    data: { peerId },
    on: (event: string, handler: (payload: unknown, ack: unknown) => void) =>
      handlers.set(event, handler),
  } as unknown as AppSocket;
  const io = {
    to: (to: string) => ({
      emit: (event: string, payload: unknown) =>
        emitted.push({ to, event, payload }),
    }),
  } as unknown as AppServer;
  registerPairingHandlers(io, socket);

  const call = (event: string, payload: unknown) =>
    new Promise<{ ok: boolean; error?: { code: string } }>((resolve) =>
      handlers.get(event)!(payload, resolve),
    );
  return { call, emitted };
}

test('create-pin is limited per socket; others are unaffected', async () => {
  join('rl-a', 'rl-room');
  join('rl-b', 'rl-room');
  join('rl-c', 'rl-room');
  const a = connect('rl-a');
  const c = connect('rl-c');

  for (let i = 0; i < env.PIN_RATE_LIMIT; i++) {
    assert.equal((await a.call('pairing:create-pin', { to: 'rl-b' })).ok, true);
  }
  const limited = await a.call('pairing:create-pin', { to: 'rl-b' });
  assert.equal(limited.error?.code, 'RATE_LIMITED');
  // A refused request asks nobody to pair.
  const requests = a.emitted.filter((e) => e.event === 'pairing:request');
  assert.equal(requests.length, env.PIN_RATE_LIMIT);

  assert.equal((await c.call('pairing:create-pin', { to: 'rl-b' })).ok, true);

  // A disconnect clears the count (its socket id is never reused).
  forgetPinRequests('rl-a');
  assert.equal((await a.call('pairing:create-pin', { to: 'rl-b' })).ok, true);
});

test('a malformed create-pin is BAD_REQUEST and not counted', async () => {
  join('rl-d', 'rl-room-2');
  join('rl-e', 'rl-room-2');
  const d = connect('rl-d');
  for (let i = 0; i < env.PIN_RATE_LIMIT + 2; i++) {
    const ack = await d.call('pairing:create-pin', { to: 42 });
    assert.equal(ack.error?.code, 'BAD_REQUEST');
  }
  assert.equal((await d.call('pairing:create-pin', { to: 'rl-e' })).ok, true);
});

test('forget tells a room member it was forgotten, not a stranger', async () => {
  join('fg-a', 'fg-room');
  join('fg-b', 'fg-room');
  join('fg-c', 'fg-other');
  const a = connect('fg-a');

  assert.equal((await a.call('pairing:forget', { peer: 'fg-b' })).ok, true);
  assert.deepEqual(a.emitted, [
    { to: 'fg-b', event: 'pairing:forgotten', payload: { peer: 'fg-a' } },
  ]);

  const stranger = await a.call('pairing:forget', { peer: 'fg-c' });
  assert.equal(stranger.error?.code, 'PEER_NOT_FOUND');
  const bad = await a.call('pairing:forget', { peer: 42 });
  assert.equal(bad.error?.code, 'BAD_REQUEST');
  assert.equal(a.emitted.length, 1);
});
