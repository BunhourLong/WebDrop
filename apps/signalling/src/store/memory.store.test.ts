import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Peer } from '@shared/events';
import { createMemoryStore } from './memory.store.js';

const peer = (id: string): Peer => ({
  id,
  deviceUuid: '0b6c1e8e-4d0a-4c2b-9a51-3f1f0c2d7e11',
  label: id,
  platform: 'linux',
  clientKind: 'Firefox',
  joinedAt: 0,
});
const room = (id: string, ...peers: Peer[]) => ({
  id,
  peers: new Map(peers.map((p) => [p.id, p])),
  createdAt: 0,
});

test('createRoom indexes its initial peers', () => {
  const store = createMemoryStore();
  store.createRoom(room('r1', peer('a')));
  assert.equal(store.findRoomIdByPeer('a'), 'r1');
  assert.equal(store.getRoom('r1')?.peers.size, 1);
});

test('addPeer / removePeer keep the peer index in sync', () => {
  const store = createMemoryStore();
  store.createRoom(room('r1'));
  store.addPeer('r1', peer('b'));
  assert.equal(store.findRoomIdByPeer('b'), 'r1');

  store.removePeer('r1', 'b');
  assert.equal(store.findRoomIdByPeer('b'), undefined);
  assert.equal(store.getRoom('r1')?.peers.size, 0);
});

test('addPeer to a missing room throws', () => {
  assert.throws(() => createMemoryStore().addPeer('nope', peer('a')));
});

test('removing a peer from an old room keeps its newer room mapping', () => {
  const store = createMemoryStore();
  store.createRoom(room('r1', peer('a')));
  store.createRoom(room('r2'));
  store.addPeer('r2', peer('a'));

  store.removePeer('r1', 'a');
  assert.equal(store.findRoomIdByPeer('a'), 'r2');
});

test('deleteRoom clears its peers from the index', () => {
  const store = createMemoryStore();
  store.createRoom(room('r1', peer('a'), peer('b')));
  store.deleteRoom('r1');
  assert.equal(store.getRoom('r1'), undefined);
  assert.equal(store.findRoomIdByPeer('a'), undefined);
  assert.equal(store.findRoomIdByPeer('b'), undefined);
  store.deleteRoom('r1'); // idempotent
});

test('pins: save, get, delete, and expiry sweep counts', () => {
  const store = createMemoryStore();
  store.savePin({ pin: '111111', roomId: 'r1', expiresAt: 100 });
  store.savePin({ pin: '222222', roomId: 'r1', expiresAt: 200 });
  store.savePin({ pin: '333333', roomId: 'r1', expiresAt: 300 });
  assert.equal(store.getPin('111111')?.roomId, 'r1');

  store.deletePin('333333');
  assert.equal(store.getPin('333333'), undefined);

  assert.equal(store.deleteExpiredPins(100), 1); // expiresAt <= now is expired
  assert.equal(store.getPin('111111'), undefined);
  assert.equal(store.getPin('222222')?.pin, '222222');
  assert.equal(store.deleteExpiredPins(100), 0);
});
