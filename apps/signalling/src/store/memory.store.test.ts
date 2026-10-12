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

const pin = (from: string, to: string, expiresAt: number) => ({
  from,
  to,
  pin: '1234',
  roomId: 'r1',
  expiresAt,
  attemptsLeft: 5,
});

test('pins: keyed by (from, to), delete, and expiry sweep counts', () => {
  const store = createMemoryStore();
  store.savePin(pin('a', 'b', 100));
  store.savePin(pin('b', 'a', 200));
  store.savePin(pin('a', 'c', 300));
  assert.equal(store.getPin('a', 'b')?.expiresAt, 100);
  assert.equal(store.getPin('b', 'a')?.expiresAt, 200); // direction matters

  store.savePin(pin('a', 'b', 150)); // re-issue replaces
  assert.equal(store.getPin('a', 'b')?.expiresAt, 150);

  store.deletePin('a', 'c');
  assert.equal(store.getPin('a', 'c'), undefined);

  // expiresAt <= now is expired
  assert.deepEqual(store.deleteExpiredPins(150), [pin('a', 'b', 150)]);
  assert.equal(store.getPin('a', 'b'), undefined);
  assert.equal(store.getPin('b', 'a')?.expiresAt, 200);
  assert.deepEqual(store.deleteExpiredPins(150), []);
});

test('deletePinsOf drops PINs the peer sent or received, only those', () => {
  const store = createMemoryStore();
  store.savePin(pin('a', 'b', 100));
  store.savePin(pin('c', 'a', 100));
  store.savePin(pin('b', 'c', 100));
  const dropped = store.deletePinsOf('a').map((r) => `${r.from}${r.to}`);
  assert.deepEqual(dropped.sort(), ['ab', 'ca']);
  assert.equal(store.getPin('b', 'c')?.from, 'b');
  assert.deepEqual(store.deletePinsOf('a'), []);
});
