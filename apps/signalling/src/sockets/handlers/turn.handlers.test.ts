import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AppSocket } from '../types.js';
import * as rooms from '../../services/room.service.js';
import {
  TURN_RATE_LIMIT,
  forgetTurnRequests,
  registerTurnHandlers,
} from './turn.handlers.js';

const config = { keyId: 'key', apiToken: 'shh', ttlMs: 60_000 };
const disabled = { ...config, keyId: '', apiToken: '' };

const iceServers = [
  { urls: ['turn:turn.test:3478'], username: 'u', credential: 'c' },
];
const cloudflare = (async () =>
  new Response(JSON.stringify({ iceServers }), {
    status: 201,
  })) as unknown as typeof fetch;
const broken = (async () =>
  new Response('', { status: 500 })) as unknown as typeof fetch;

const join = (peerId: string, roomKey: string) =>
  rooms.joinRoom({
    roomKey,
    peerId,
    deviceUuid: randomUUID(),
    label: peerId,
    platform: 'linux',
    clientKind: 'Chrome',
  });

type Result = {
  ok: boolean;
  data?: { iceServers: { username?: string }[]; expiresAt: number };
  error?: { code: string };
};

function connect(peerId: string, turn = config, fetchFn = cloudflare) {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const socket = {
    data: { peerId },
    on: (event: string, handler: (...args: unknown[]) => void) =>
      handlers.set(event, handler),
  } as unknown as AppSocket;
  registerTurnHandlers(socket, turn, fetchFn);
  return (...payload: unknown[]) =>
    new Promise<Result>((resolve) =>
      handlers.get('turn:credentials')!(...payload, resolve),
    );
}

test('only a joined socket gets credentials', async () => {
  const call = connect('turn-a');
  assert.equal((await call()).error?.code, 'NOT_IN_ROOM');

  join('turn-a', 'turn-room');
  const result = await call();
  assert.equal(result.ok, true);
  assert.deepEqual(result.data!.iceServers, iceServers);
  assert.ok(result.data!.expiresAt > Date.now());
  // A stray payload before the ack is tolerated.
  assert.equal((await call({})).ok, true);
});

test('issuance is rate-limited per socket; others are unaffected', async () => {
  join('turn-b', 'turn-room-2');
  join('turn-c', 'turn-room-2');
  const b = connect('turn-b');
  for (let i = 0; i < TURN_RATE_LIMIT; i++) assert.equal((await b()).ok, true);
  assert.equal((await b()).error?.code, 'RATE_LIMITED');
  assert.equal((await connect('turn-c')()).ok, true);

  forgetTurnRequests('turn-b');
  assert.equal((await b()).ok, true);
});

test('TURN disabled: success with no ICE servers', async () => {
  join('turn-d', 'turn-room-3');
  const result = await connect('turn-d', disabled)();
  assert.equal(result.ok, true);
  assert.deepEqual(result.data!.iceServers, []);
});

test('Cloudflare failing acks INTERNAL', async () => {
  join('turn-e', 'turn-room-4');
  const result = await connect('turn-e', config, broken)();
  assert.equal(result.ok, false);
  assert.equal(result.error?.code, 'INTERNAL');
});
