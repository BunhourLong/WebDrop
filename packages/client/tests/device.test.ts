import { expect, test } from 'vitest';
import { DEVICE_KEY, loadDevice, saveDeviceLabel, uuidV4 } from '../src/device';
import type { Storage } from '../src/storage';

const fresh = {
  label: 'Web browser',
  platform: 'macos',
  clientKind: 'browser',
} as const;

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getString: (k: string) => map.get(k),
    set: (k: string, v: string) => void map.set(k, v),
  } as Storage;
}

test('uuidV4 is a v4 UUID, different every call', () => {
  const v4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const a = uuidV4();
  expect(a).toMatch(v4);
  expect(uuidV4()).not.toBe(a);
});

test('mints the identity once, then keeps the uuid and a renamed label', () => {
  const storage = memoryStorage();
  saveDeviceLabel(storage, 'early'); // nothing stored yet: no-op
  expect(storage.getString(DEVICE_KEY)).toBeUndefined();

  const first = loadDevice(storage, fresh, 5);
  expect(first).toMatchObject(fresh);
  expect(JSON.parse(storage.getString(DEVICE_KEY)!)).toEqual({
    uuid: first.deviceUuid,
    label: 'Web browser',
    platform: 'macos',
    createdAt: 5,
  });

  saveDeviceLabel(storage, 'Desk');
  expect(loadDevice(storage, fresh)).toEqual({
    ...fresh,
    deviceUuid: first.deviceUuid,
    label: 'Desk',
  });
});
