import { expect, test } from 'vitest';
import type { Peer } from '@webdrop/shared';
import type { Storage } from '../src/storage';
import {
  TRUSTED_KEY,
  clearTrusted,
  isTrusted,
  loadTrusted,
  onTrustedChange,
  removeTrusted,
  touchTrusted,
  trustPeer,
} from '../src/trusted';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getString: k => map.get(k),
    set: (k, v) => void map.set(k, v),
    delete: k => void map.delete(k),
    clearAll: () => map.clear(),
  };
}

const peer = (deviceUuid: string, label = 'Pixel'): Peer => ({
  id: `socket-${deviceUuid}`,
  deviceUuid,
  label,
  platform: 'android',
  clientKind: 'Android app',
  joinedAt: 0,
});

test('U2.7: add -> isTrusted -> remove, keyed by device UUID', () => {
  const storage = memoryStorage();
  expect(isTrusted(loadTrusted(storage), 'u1')).toBe(false);

  trustPeer(storage, peer('u1'), 10);
  trustPeer(storage, peer('u2', 'Mac'), 20);
  const trusted = loadTrusted(storage);
  expect(isTrusted(trusted, 'u1')).toBe(true);
  expect(trusted.u1).toEqual({
    label: 'Pixel',
    platform: 'android',
    pairedAt: 10,
    lastUsedAt: 10,
  });
  // Keyed by uuid only: neither the socket id nor the label counts.
  expect(isTrusted(trusted, 'socket-u1')).toBe(false);
  expect(isTrusted(trusted, 'Pixel')).toBe(false);

  const after = removeTrusted(storage, 'u1');
  expect(isTrusted(after, 'u1')).toBe(false);
  expect(isTrusted(after, 'u2')).toBe(true);
  expect(JSON.parse(storage.getString(TRUSTED_KEY)!)).toEqual(after);

  // Removing someone who isn't trusted changes nothing.
  expect(removeTrusted(storage, 'nobody')).toEqual(after);
});

test('isTrusted ignores inherited keys', () => {
  expect(isTrusted({}, 'constructor')).toBe(false);
  expect(isTrusted({}, 'toString')).toBe(false);
});

test('touch updates lastUsedAt only, and only for trusted peers', () => {
  const storage = memoryStorage();
  trustPeer(storage, peer('u1'), 10);

  const touched = touchTrusted(storage, 'u1', 99);
  expect(touched.u1).toMatchObject({ pairedAt: 10, lastUsedAt: 99 });
  expect(loadTrusted(storage).u1.lastUsedAt).toBe(99);

  expect(touchTrusted(storage, 'stranger', 100)).toEqual(touched);
  expect(isTrusted(loadTrusted(storage), 'stranger')).toBe(false);
});

test('listeners hear every change; unsubscribe stops them', () => {
  const storage = memoryStorage();
  const heard: string[] = [];
  const stop = onTrustedChange(() =>
    heard.push(storage.getString(TRUSTED_KEY) ?? 'none'),
  );

  trustPeer(storage, peer('u1'), 1);
  touchTrusted(storage, 'u1', 2);
  removeTrusted(storage, 'u1');
  clearTrusted(storage);
  expect(heard).toHaveLength(4);
  expect(heard.at(-1)).toBe('none');

  stop();
  trustPeer(storage, peer('u2'), 3);
  expect(heard).toHaveLength(4);
});
