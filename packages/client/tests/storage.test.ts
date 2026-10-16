import { expect, test } from 'vitest';
import { DEVICE_KEY, loadDevice, saveDeviceLabel } from '../src/device';
import { HISTORY_KEY, loadHistory } from '../src/history';
import { readJson, type Storage } from '../src/storage';
import { TRUSTED_KEY, loadTrusted } from '../src/trusted';

function memoryStorage(entries: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(entries));
  return {
    getString: k => map.get(k),
    set: (k, v) => void map.set(k, v),
    delete: k => void map.delete(k),
    clearAll: () => map.clear(),
  };
}

const fresh = {
  label: 'Web browser',
  platform: 'macos',
  clientKind: 'browser',
} as const;

test('readJson: missing key is the fallback, nothing written', () => {
  const storage = memoryStorage();
  expect(readJson(storage, 'k', { a: 1 })).toEqual({ a: 1 });
  expect(storage.getString('k')).toBeUndefined();
});

test('readJson: a stored object comes back', () => {
  const storage = memoryStorage({ k: '{"a":2}' });
  expect(readJson(storage, 'k', {})).toEqual({ a: 2 });
});

test.each(['{bad json', 'null', '"text"', '42', '[]'])(
  'readJson: %s is dropped and reads as the fallback',
  raw => {
    const storage = memoryStorage({ k: raw });
    expect(readJson(storage, 'k', 'fallback')).toBe('fallback');
    expect(storage.getString('k')).toBeUndefined();
  },
);

test('readJson: a custom check rejects the wrong shape', () => {
  const storage = memoryStorage({ k: '{"a":1}' });
  expect(readJson(storage, 'k', [], Array.isArray)).toEqual([]);
  expect(storage.getString('k')).toBeUndefined();
});

test.each(['{bad json', 'null', '{"label":"no uuid"}'])(
  'a corrupt identity (%s) is replaced by a fresh one',
  raw => {
    const storage = memoryStorage({ [DEVICE_KEY]: raw });
    const device = loadDevice(storage, fresh);
    expect(device.label).toBe('Web browser');
    expect(JSON.parse(storage.getString(DEVICE_KEY)!).uuid).toBe(
      device.deviceUuid,
    );
    // And it stays: the next launch reads the same uuid.
    expect(loadDevice(storage, fresh).deviceUuid).toBe(device.deviceUuid);
  },
);

test('a rename onto a corrupt identity is a no-op, not a crash', () => {
  const storage = memoryStorage({ [DEVICE_KEY]: '{bad json' });
  saveDeviceLabel(storage, 'Desk');
  expect(storage.getString(DEVICE_KEY)).toBeUndefined();
});

test('corrupt trusted peers read as none', () => {
  const storage = memoryStorage({ [TRUSTED_KEY]: '{bad json' });
  expect(loadTrusted(storage)).toEqual({});
  expect(storage.getString(TRUSTED_KEY)).toBeUndefined();
});

test('corrupt history reads as empty', () => {
  for (const raw of ['{bad json', '{"not":"a list"}']) {
    const storage = memoryStorage({ [HISTORY_KEY]: raw });
    expect(loadHistory(storage)).toEqual([]);
  }
});
