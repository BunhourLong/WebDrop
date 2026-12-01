import { expect, it, vi } from 'vitest';
import { pairDoc, transferDoc } from '@webdrop/shared/firestore';
import { createCloud } from '../../src/cloud';
import { loadDevice } from '../../src/device';
import type { TransferEntry } from '../../src/history';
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

const PEER = '9f1c2e3d-4b5a-4c6d-8e7f-0a1b2c3d4e5f';
const OFFER = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const HASH = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

const entry = (over: Partial<TransferEntry> = {}): TransferEntry => ({
  kind: 'transfer',
  id: OFFER,
  at: Date.now(),
  startedAt: Date.now() - 2_000,
  deviceUuid: PEER,
  label: ' Pixel 8 ',
  platform: 'android',
  direction: 'sent',
  outcome: 'completed',
  totalBytes: 3,
  files: [
    { name: 'a.txt', sizeBytes: 3, mimeType: 'text/plain', sha256: HASH },
  ],
  ...over,
});

function setup({ withDevice = true } = {}) {
  const store = new FakeStore();
  const auth = new FakeAuth();
  auth.user = {
    uid: 'anon-1',
    email: null,
    displayName: null,
    photoURL: null,
    isAnonymous: true,
  }; // anonymous session
  const storage = memoryStorage();
  const self = withDevice
    ? loadDevice(storage, {
        label: 'Chrome on Mac',
        platform: 'macos',
        clientKind: 'browser',
      })
    : undefined;
  const cloud = createCloud({
    store,
    auth,
    storage,
    isOnline: () => true,
    log: () => {},
  });
  return { store, cloud, self };
}

it('a finished transfer is written to users/{uid}/transfers/{offerId}', async () => {
  const { store, cloud, self } = setup();
  cloud.roomHooks.onHistory!(entry());

  const path = transferDoc('anon-1', OFFER);
  await vi.waitFor(() => expect(store.docs.has(path)).toBe(true));
  expect(store.docs.get(path)).toMatchObject({
    deviceUuid: self!.deviceUuid,
    direction: 'sent',
    peerUuid: PEER,
    peerLabel: 'Pixel 8',
    outcome: 'completed',
    fileCount: 1,
    totalBytes: 3,
    relayed: false,
    files: [
      { name: 'a.txt', sizeBytes: 3, mimeType: 'text/plain', sha256: HASH },
    ],
  });
});

it('an unfinished transfer is stored without file hashes', async () => {
  const { store, cloud } = setup();
  cloud.roomHooks.onHistory!(
    entry({
      direction: 'received',
      outcome: 'declined',
      files: [{ name: 'a.txt', sizeBytes: 3, mimeType: 'text/plain' }],
    }),
  );

  const path = transferDoc('anon-1', OFFER);
  await vi.waitFor(() => expect(store.docs.has(path)).toBe(true));
  const doc = store.docs.get(path)!;
  expect(doc).toMatchObject({ direction: 'received', outcome: 'declined' });
  expect(doc.files).toEqual([
    { name: 'a.txt', sizeBytes: 3, mimeType: 'text/plain' },
  ]);
});

it('records a verified TURN path in cloud history', async () => {
  const { store, cloud } = setup();
  cloud.roomHooks.onHistory!(entry({ connectionPath: 'relay' }));

  const path = transferDoc('anon-1', OFFER);
  await vi.waitFor(() =>
    expect(store.docs.get(path)).toMatchObject({ relayed: true }),
  );
});

it('writes nothing before this device has an identity', async () => {
  const { store, cloud } = setup({ withDevice: false });
  cloud.roomHooks.onHistory!(entry());
  await new Promise(r => setTimeout(r, 0));
  expect([...store.docs.keys()]).toEqual([]);
});

it('a pairing attempt is never uploaded; only a successful pairing is, as pairings/{peerUuid}', async () => {
  const { store, cloud, self } = setup();
  cloud.roomHooks.onHistory!({
    kind: 'pairing',
    id: '5a6b7c8d-9e0f-4a1b-8c3d-4e5f6a7b8c9d',
    at: Date.now(),
    deviceUuid: PEER,
    label: 'Pixel 8',
    platform: 'android',
    role: 'sender',
    outcome: 'paired',
  });
  await new Promise(r => setTimeout(r, 0));
  expect([...store.docs.keys()]).toEqual([]);

  cloud.roomHooks.onTrusted!(PEER, {
    label: 'Pixel 8',
    platform: 'android',
    pairedAt: 1,
    lastUsedAt: 1,
  });
  const path = pairDoc('anon-1', self!.deviceUuid, PEER);
  expect(path).toBe(
    `users/anon-1/devices/${self!.deviceUuid}/pairings/${PEER}`,
  );
  await vi.waitFor(() => expect(store.docs.has(path)).toBe(true));
  expect(store.docs.get(path)).toMatchObject({
    peerUuid: PEER,
    peerLabel: 'Pixel 8',
    peerPlatform: 'android',
  });

  // Removing the paired device deletes just that document.
  cloud.roomHooks.onForgotten!(PEER);
  await vi.waitFor(() => expect(store.docs.has(path)).toBe(false));
});
