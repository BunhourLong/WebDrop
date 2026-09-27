import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../config/env.js';
import * as rooms from './room.service.js';

// The service uses the process-wide store, so every test uses fresh peer ids.
let n = 0;
const peer = () => ({
  peerId: `p${++n}`,
  displayName: 'Pixel',
  platform: 'android' as const,
});
const code = (c: string) => (e: unknown) =>
  e instanceof rooms.RoomError && e.code === c;

test('createRoom puts the creator in a fresh room', () => {
  const a = peer();
  const { room, self } = rooms.createRoom(a);
  assert.equal(self.id, a.peerId);
  assert.deepEqual(room.peers, [self]);
  assert.ok(rooms.isPeerInRoom(room.roomId, a.peerId));
});

test('joinRoom adds a peer; joining again is a no-op', () => {
  const { room } = rooms.createRoom(peer());
  const b = peer();
  rooms.joinRoom({ ...b, roomId: room.roomId });
  const again = rooms.joinRoom({ ...b, roomId: room.roomId });
  assert.equal(again.room.peers.length, 2);
});

test('joinRoom rejects missing room, full room, peer in another room', () => {
  assert.throws(
    () => rooms.joinRoom({ ...peer(), roomId: 'nope' }),
    code('ROOM_NOT_FOUND'),
  );

  const { room } = rooms.createRoom(peer());
  for (let i = 1; i < env.MAX_ROOM_PEERS; i++) {
    rooms.joinRoom({ ...peer(), roomId: room.roomId });
  }
  assert.throws(
    () => rooms.joinRoom({ ...peer(), roomId: room.roomId }),
    code('ROOM_FULL'),
  );

  const c = peer();
  rooms.createRoom(c);
  const other = rooms.createRoom(peer()).room.roomId;
  assert.throws(
    () => rooms.joinRoom({ ...c, roomId: other }),
    code('BAD_REQUEST'),
  );
  assert.throws(() => rooms.createRoom(c), code('BAD_REQUEST'));
});

test('leaveRoom removes the peer and drops the room when empty', () => {
  const a = peer();
  const b = peer();
  const { room } = rooms.createRoom(a);
  rooms.joinRoom({ ...b, roomId: room.roomId });

  rooms.leaveRoom(room.roomId, a.peerId);
  assert.deepEqual(
    rooms.getRoomState(room.roomId)?.peers.map((p) => p.id),
    [b.peerId],
  );
  assert.throws(
    () => rooms.leaveRoom(room.roomId, a.peerId),
    code('NOT_IN_ROOM'),
  );

  rooms.leaveRoom(room.roomId, b.peerId);
  assert.equal(rooms.getRoomState(room.roomId), undefined);
  rooms.createRoom(a); // free to start a new room after leaving
});

test('removePeerEverywhere returns the room once, then undefined', () => {
  const a = peer();
  const { room } = rooms.createRoom(a);
  assert.equal(rooms.removePeerEverywhere(a.peerId), room.roomId);
  assert.equal(rooms.removePeerEverywhere(a.peerId), undefined);
  assert.equal(rooms.getRoomState(room.roomId), undefined);
  assert.equal(rooms.isPeerInRoom(room.roomId, a.peerId), false);
});
