import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AppServer, AppSocket } from '../types.js';
import * as rooms from '../../services/room.service.js';
import { registerSignalingHandlers } from './signaling.handlers.js';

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
  registerSignalingHandlers(io, socket);

  const call = (event: string, payload: unknown) =>
    new Promise((resolve) => handlers.get(event)!(payload, resolve));
  return { call, emitted };
}

const description = { type: 'offer', sdp: 'v=0' };
const offer = {
  offerId: '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b',
  files: [
    {
      fileId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      name: 'photo.jpg',
      size: 70_000,
      mime: 'image/jpeg',
    },
  ],
  totalBytes: 70_000,
  expiresAt: 1_800_000_000_000,
};

test('signal:offer relays the TransferOffer to the target only', async () => {
  join('relay-a', 'relay-room');
  join('relay-b', 'relay-room');
  const a = connect('relay-a');

  const ack = await a.call('signal:offer', {
    roomId: 'relay-room',
    to: 'relay-b',
    description,
    offer,
  });

  assert.deepEqual(ack, { ok: true, data: null });
  assert.deepEqual(a.emitted, [
    {
      to: 'relay-b',
      event: 'signal:offer',
      payload: { roomId: 'relay-room', from: 'relay-a', description, offer },
    },
  ]);
});

test('signal:offer rejects a malformed TransferOffer', async () => {
  join('bad-a', 'bad-room');
  join('bad-b', 'bad-room');
  const a = connect('bad-a');

  for (const bad of [
    { ...offer, files: [] },
    { ...offer, files: [{ ...offer.files[0], size: -1 }] },
    { ...offer, offerId: 'nope' },
  ]) {
    const ack = (await a.call('signal:offer', {
      roomId: 'bad-room',
      to: 'bad-b',
      description,
      offer: bad,
    })) as { ok: boolean; error?: { code: string } };
    assert.equal(ack.error?.code, 'BAD_REQUEST');
  }
  assert.deepEqual(a.emitted, []);
});

test('signal:answer relays a rollback (decline)', async () => {
  join('dec-a', 'dec-room');
  join('dec-b', 'dec-room');
  const b = connect('dec-b');
  const rollback = { type: 'rollback', sdp: '' };

  await b.call('signal:answer', {
    roomId: 'dec-room',
    to: 'dec-a',
    description: rollback,
  });

  assert.deepEqual(b.emitted[0]?.payload, {
    roomId: 'dec-room',
    from: 'dec-b',
    description: rollback,
  });
});
