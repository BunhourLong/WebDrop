/**
 * "Same Wi-Fi only" behind a proxy (Render + Cloudflare): devices must be
 * grouped by their own public IP, never by the proxy's private address.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as rooms from './room.service.js';

// Render's proxy reaches Node from a private address; the real clients are
// only in the forwarding headers.
const PROXY = '10.214.3.7';
const ALICE_HOME = '203.0.113.7';
const BOB_HOME = '198.51.100.9';

test('misconfigured (hops 0, no header): users behind the proxy never share a room', () => {
  const opts = { hops: 0, ipHeader: '' };
  const alice = rooms.networkKey(PROXY, { 'x-forwarded-for': ALICE_HOME }, opts);
  const bob = rooms.networkKey(PROXY, { 'x-forwarded-for': BOB_HOME }, opts);
  assert.notEqual(alice, bob);
  // Fails closed: even the same home gets separate rooms until it is fixed,
  // rather than everyone landing in the shared LAN room.
  const lan = rooms.networkKey('192.168.1.10', {}, opts);
  const again = rooms.networkKey(PROXY, { 'x-forwarded-for': ALICE_HOME }, opts);
  assert.notEqual(alice, again);
  assert.notEqual(alice, lan);
});

test('CLIENT_IP_HEADER: grouped by the visitor IP the edge reports', () => {
  const opts = { hops: 0, ipHeader: 'cf-connecting-ip' };
  const at = (ip: string, forged = '') =>
    rooms.networkKey(
      PROXY,
      { 'cf-connecting-ip': ip, 'x-forwarded-for': `${forged}${ip}` },
      opts,
    );
  // Same home Wi-Fi: same room. Different homes: different rooms.
  assert.equal(at(ALICE_HOME), at(ALICE_HOME));
  assert.notEqual(at(ALICE_HOME), at(BOB_HOME));
  // A forged X-Forwarded-For can't move anyone into another home's room.
  assert.equal(at(ALICE_HOME, `${BOB_HOME}, `), at(ALICE_HOME));
});

test('TRUST_PROXY_HOPS that lands on a private hop also fails closed', () => {
  const opts = { hops: 1, ipHeader: '' };
  const viaInternalHop = (client: string) =>
    rooms.networkKey(
      PROXY,
      { 'x-forwarded-for': `${client}, 10.0.0.9` },
      opts,
    );
  assert.notEqual(viaInternalHop(ALICE_HOME), viaInternalHop(ALICE_HOME));
  assert.notEqual(viaInternalHop(ALICE_HOME), viaInternalHop(BOB_HOME));

  // With the right hop count, the same home shares a room again.
  const ok = { hops: 2, ipHeader: '' };
  const right = (client: string) =>
    rooms.networkKey(PROXY, { 'x-forwarded-for': `${client}, 10.0.0.9` }, ok);
  assert.equal(right(ALICE_HOME), right(ALICE_HOME));
  assert.notEqual(right(ALICE_HOME), right(BOB_HOME));
});

test('a server on the LAN itself (no proxy) keeps its Wi-Fi in one room', () => {
  const opts = { hops: 0, ipHeader: 'cf-connecting-ip' };
  assert.equal(
    rooms.networkKey('192.168.1.10', {}, opts),
    rooms.networkKey('192.168.1.42', {}, opts),
  );
});

test('an isolated room is stable for one connection, so a repeated join is a no-op', () => {
  const opts = { hops: 0, ipHeader: '', connection: 'socket-1' };
  const headers = { 'x-forwarded-for': ALICE_HOME };
  assert.equal(
    rooms.networkKey(PROXY, headers, opts),
    rooms.networkKey(PROXY, headers, opts),
  );
  assert.notEqual(
    rooms.networkKey(PROXY, headers, opts),
    rooms.networkKey(PROXY, headers, { ...opts, connection: 'socket-2' }),
  );
});
