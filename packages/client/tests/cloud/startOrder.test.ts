import { expect, it } from 'vitest';
import { deviceDoc, pairDoc, userDoc } from '@webdrop/shared/firestore';
import { createCloud } from '../../src/cloud';
import { loadDevice } from '../../src/device';
import type { Storage } from '../../src/storage';
import { FakeAuth, FakeStore } from './fakes';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getString: k => map.get(k),
    set: (k, v) => void map.set(k, v),
    delete: k => void map.delete(k),
    clearAll: () => map.clear(),
  };
}
const fresh = {
  label: 'Chrome on Mac',
  platform: 'macos',
  clientKind: 'browser',
} as const;
const PEER = '9f1c2e3d-4b5a-4c6d-8e7f-0a1b2c3d4e5f';

function setup() {
  const store = new FakeStore();
  const auth = new FakeAuth();
  const storage = memoryStorage();
  const cloud = createCloud({
    store,
    auth,
    storage,
    isOnline: () => true,
    log: () => {},
  });
  return { store, auth, storage, cloud };
}

it('first launch, identity created after start(): no device doc (the bug)', async () => {
  const { store, auth, storage, cloud } = setup();
  await cloud.session.start(); // the old main.tsx order
  const device = loadDevice(storage, fresh); // Home mounts afterwards
  const uid = auth.currentUser()!.uid;

  expect(store.docs.has(userDoc(uid))).toBe(true);
  expect(store.docs.has(deviceDoc(uid, device.deviceUuid))).toBe(false);

  // A pairing then lands under a device doc that doesn't exist.
  cloud.roomHooks.onTrusted!(PEER, {
    label: 'Pixel',
    platform: 'android',
    pairedAt: 1,
    lastUsedAt: 1,
  });
  await new Promise(r => setTimeout(r, 0));
  expect(store.docs.has(pairDoc(uid, device.deviceUuid, PEER))).toBe(true);
  expect(store.docs.has(deviceDoc(uid, device.deviceUuid))).toBe(false);
});

it('first launch, identity created before start(): user and device docs (the fix)', async () => {
  const { store, auth, storage, cloud } = setup();
  const device = loadDevice(storage, fresh); // the new main.tsx order
  await cloud.session.start();
  const uid = auth.currentUser()!.uid;

  expect(store.docs.has(userDoc(uid))).toBe(true);
  expect(store.docs.get(deviceDoc(uid, device.deviceUuid))).toMatchObject({
    label: 'Chrome on Mac',
    platform: 'macos',
  });
});
