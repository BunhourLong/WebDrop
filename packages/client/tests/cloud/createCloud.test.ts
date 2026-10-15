import { expect, it } from 'vitest';
import {
  pairDoc,
  pairToFirestore,
  pairingDoc,
  pairingToFirestore,
  type PairingRecord,
  type TrustedPair,
} from '@webdrop/shared/firestore';
import {
  DEVICE_UUID,
  NOW,
  PEER_UUID,
  fakeAdapter,
} from '@webdrop/shared/firestore/testData';
import { createCloud } from '../../src/cloud';
import { DEVICE_KEY } from '../../src/device';
import { loadHistory } from '../../src/history';
import type { Storage } from '../../src/storage';
import { TRUSTED_KEY, loadTrusted } from '../../src/trusted';
import { FakeAuth, FakeStore } from './fakes';

const NEWER_LOCALLY = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const CLOUD_ONLY = '3e4f5a6b-7c8d-4e9f-8a1b-2c3d4e5f6a7b';
const OTHER_DEVICE = '4f5a6b7c-8d9e-4f0a-9b2c-3d4e5f6a7b8c';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getString: k => map.get(k),
    set: (k, v) => void map.set(k, v),
    delete: k => void map.delete(k),
    clearAll: () => map.clear(),
  };
}

const pair = (peerUuid: string, peerLabel: string, lastUsedAt: number) => ({
  peerUuid,
  peerLabel,
  peerPlatform: 'windows' as const,
  pairedAt: NOW - 9_000,
  lastUsedAt,
});

const pairing = (id: string, deviceUuid: string): PairingRecord => ({
  id,
  deviceUuid,
  peerUuid: CLOUD_ONLY,
  peerLabel: 'Mac',
  peerPlatform: 'macos',
  role: 'receiver',
  outcome: 'paired',
  at: NOW - 100,
});

it('start() merges cloud pairs and pairings into local storage, newest wins', async () => {
  const store = new FakeStore();
  const auth = new FakeAuth();
  auth.user = { uid: 'alice', email: 'alice@webdrop.test' }; // restored
  const storage = memoryStorage();
  storage.set(
    DEVICE_KEY,
    JSON.stringify({
      uuid: DEVICE_UUID,
      label: 'Pixel 7',
      platform: 'android',
      createdAt: NOW - 1,
    }),
  );
  const local = {
    [PEER_UUID]: {
      label: 'Old name',
      platform: 'windows',
      pairedAt: NOW - 9_000,
      lastUsedAt: NOW - 5_000,
    },
    [NEWER_LOCALLY]: {
      label: 'Local name',
      platform: 'windows',
      pairedAt: NOW - 9_000,
      lastUsedAt: NOW,
    },
  };
  storage.set(TRUSTED_KEY, JSON.stringify(local));
  const cloudPairs: TrustedPair[] = [
    pair(PEER_UUID, 'New name', NOW),
    pair(NEWER_LOCALLY, 'Stale name', NOW - 5_000),
    pair(CLOUD_ONLY, 'Mac', NOW - 1_000),
  ];
  for (const p of cloudPairs) {
    store.docs.set(
      pairDoc('alice', DEVICE_UUID, p.peerUuid),
      pairToFirestore(p, fakeAdapter),
    );
  }
  for (const [id, device] of [
    ['5a6b7c8d-9e0f-4a1b-8c3d-4e5f6a7b8c9d', DEVICE_UUID],
    ['6b7c8d9e-0f1a-4b2c-9d4e-5f6a7b8c9d0e', OTHER_DEVICE],
  ]) {
    store.docs.set(
      pairingDoc('alice', id),
      pairingToFirestore(pairing(id, device), fakeAdapter),
    );
  }

  const cloud = createCloud({
    store,
    auth,
    storage,
    isOnline: () => true,
    log: () => {},
    now: () => NOW,
  });
  await cloud.session.start();
  await cloud.session.start(); // again: nothing duplicated

  expect(loadTrusted(storage)).toEqual({
    [PEER_UUID]: {
      label: 'New name',
      platform: 'windows',
      pairedAt: NOW - 9_000,
      lastUsedAt: NOW,
    },
    [NEWER_LOCALLY]: local[NEWER_LOCALLY],
    [CLOUD_ONLY]: {
      label: 'Mac',
      platform: 'windows',
      pairedAt: NOW - 9_000,
      lastUsedAt: NOW - 1_000,
    },
  });
  // Only this device's pairings: local history is this device's log.
  expect(loadHistory(storage)).toEqual([
    {
      kind: 'pairing',
      id: '5a6b7c8d-9e0f-4a1b-8c3d-4e5f6a7b8c9d',
      at: NOW - 100,
      deviceUuid: CLOUD_ONLY,
      label: 'Mac',
      platform: 'macos',
      role: 'receiver',
      outcome: 'paired',
    },
  ]);
});
