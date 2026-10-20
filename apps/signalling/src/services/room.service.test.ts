import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../config/env.js';
import * as rooms from './room.service.js';

// The service uses the process-wide store, so every test uses fresh ids.
let n = 0;
const peer = () => ({
  peerId: `p${++n}`,
  deviceUuid: randomUUID(),
  label: 'Pixel',
  platform: 'android' as const,
  clientKind: 'Android app',
});
const freshKey = () => `room${++n}`;
const code = (c: string) => (e: unknown) =>
  e instanceof rooms.RoomError && e.code === c;

test('networkKey: one key per public IPv4, per IPv6 /64, one for LANs', () => {
  const key = (ip: string) => rooms.networkKey(ip, {}, { hops: 0 });

  assert.equal(key('203.0.113.7'), key('::ffff:203.0.113.7'));
  assert.notEqual(key('203.0.113.7'), key('203.0.113.8'));
  assert.doesNotMatch(key('203.0.113.7'), /203/); // hashed, never the IP

  const lan = key('192.168.1.10');
  for (const ip of ['10.0.0.2', '172.20.1.1', '127.0.0.1', '::1', 'fe80::1']) {
    assert.equal(key(ip), lan, ip);
  }
  assert.notEqual(key('203.0.113.7'), lan);

  assert.equal(key('2001:db8:0:1::5'), key('2001:0DB8:0000:0001:aa:bb:cc:dd'));
  assert.notEqual(key('2001:db8:0:1::5'), key('2001:db8:0:2::5'));
});

test('networkKey trusts X-Forwarded-For only through the proxy hops', () => {
  const direct = rooms.networkKey('198.51.100.1');
  const client = rooms.networkKey('203.0.113.7');

  const xff = (value: string) => ({ 'x-forwarded-for': value });
  // hops 0: a forged header is ignored.
  assert.equal(
    rooms.networkKey('198.51.100.1', xff('203.0.113.7'), { hops: 0 }),
    direct,
  );
  // hops 1: the entry our proxy appended wins; the forged first one doesn't.
  assert.equal(
    rooms.networkKey('198.51.100.1', xff('6.6.6.6, 203.0.113.7'), { hops: 1 }),
    client,
  );
  // Fewer entries than hops: fall back to the socket address.
  assert.equal(
    rooms.networkKey('198.51.100.1', xff('203.0.113.7'), { hops: 2 }),
    direct,
  );
});

test('joinRoom creates the room on first join; rejoining is a no-op', () => {
  const roomKey = freshKey();
  const a = peer();
  const first = rooms.joinRoom({ ...a, roomKey });
  assert.equal(first.roomKey, roomKey);
  assert.deepEqual(first.peers, [first.self]);
  assert.equal(first.self.id, a.peerId);

  const b = peer();
  rooms.joinRoom({ ...b, roomKey });
  const again = rooms.joinRoom({ ...b, roomKey });
  assert.equal(again.peers.length, 2);
});

test('joinRoom rejects a second socket with the same deviceUuid', () => {
  const roomKey = freshKey();
  const real = peer();
  rooms.joinRoom({ ...real, roomKey });

  const impostor = { ...peer(), deviceUuid: real.deviceUuid };
  assert.throws(
    () => rooms.joinRoom({ ...impostor, roomKey }),
    code('DEVICE_IN_USE'),
  );
  // The real device's retried join is still a no-op, not a clash.
  assert.equal(rooms.joinRoom({ ...real, roomKey }).peers.length, 1);

  // Once the first socket is gone (disconnect, or its ping timed out), the
  // same device can join again on a new socket.
  rooms.removePeerEverywhere(real.peerId);
  const back = rooms.joinRoom({ ...impostor, roomKey });
  assert.equal(back.self.deviceUuid, real.deviceUuid);

  // Another room may hold the same uuid: trust only matters within a room.
  const elsewhere = { ...peer(), deviceUuid: real.deviceUuid };
  rooms.joinRoom({ ...elsewhere, roomKey: freshKey() });
});

test('joinRoom rejects a full room and a peer in another room', () => {
  const roomKey = freshKey();
  for (let i = 0; i < env.MAX_ROOM_PEERS; i++) {
    rooms.joinRoom({ ...peer(), roomKey });
  }
  assert.throws(
    () => rooms.joinRoom({ ...peer(), roomKey }),
    code('ROOM_FULL'),
  );

  const c = peer();
  rooms.joinRoom({ ...c, roomKey: freshKey() });
  assert.throws(
    () => rooms.joinRoom({ ...c, roomKey: freshKey() }),
    code('BAD_REQUEST'),
  );
});

test('leaveRoom removes the peer and drops the room when empty', () => {
  const roomKey = freshKey();
  const a = peer();
  const b = peer();
  rooms.joinRoom({ ...a, roomKey });
  rooms.joinRoom({ ...b, roomKey });

  assert.equal(rooms.leaveRoom(a.peerId), roomKey);
  assert.deepEqual(
    rooms.getRoomState(roomKey)?.peers.map((p) => p.id),
    [b.peerId],
  );
  assert.throws(() => rooms.leaveRoom(a.peerId), code('NOT_IN_ROOM'));

  rooms.leaveRoom(b.peerId);
  assert.equal(rooms.getRoomState(roomKey), undefined);
  rooms.joinRoom({ ...a, roomKey: freshKey() }); // free to join after leaving
});

test('renamePeer changes only the label; NOT_IN_ROOM outside a room', () => {
  const roomKey = freshKey();
  const a = peer();
  const { self } = rooms.joinRoom({ ...a, roomKey });

  assert.equal(rooms.renamePeer(a.peerId, 'Desk PC'), roomKey);
  assert.deepEqual(rooms.getRoomState(roomKey)?.peers, [
    { ...self, label: 'Desk PC' },
  ]);
  assert.throws(() => rooms.renamePeer('ghost', 'x'), code('NOT_IN_ROOM'));
});

test('removePeerEverywhere returns the room once, then undefined', () => {
  const roomKey = freshKey();
  const a = peer();
  rooms.joinRoom({ ...a, roomKey });
  assert.equal(rooms.removePeerEverywhere(a.peerId), roomKey);
  assert.equal(rooms.removePeerEverywhere(a.peerId), undefined);
  assert.equal(rooms.getRoomState(roomKey), undefined);
  assert.equal(rooms.isPeerInRoom(roomKey, a.peerId), false);
});
