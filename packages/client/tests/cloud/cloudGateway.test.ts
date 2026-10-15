import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import {
  HISTORY_PAGE_SIZE,
  QUERY_LIMIT_MAX,
  deviceDoc,
  pairDoc,
  pairingDoc,
  transferDoc,
  transferToFirestore,
  userDoc,
  type HistoryRecord,
  type PairingRecord,
} from '@webdrop/shared/firestore';
import {
  DEVICE_UUID,
  NOW,
  PEER_UUID,
  TRANSFER_ID,
  fakeAdapter,
  sampleDevice,
  samplePair,
  sampleRecord,
} from '@webdrop/shared/firestore/testData';
import { createCloudGateway } from '../../src/cloud/cloudGateway';
import { FakeStore } from './fakes';
import type { AuthUser } from '../../src/cloud/ports';

const ALICE: AuthUser = { uid: 'alice', email: 'alice@webdrop.test' };

let store: FakeStore;
let user: AuthUser | null;
type Log = (message: string, err?: unknown) => void;
let log: ReturnType<typeof vi.fn<Log>>;
const gateway = () =>
  createCloudGateway({
    store,
    user: () => user,
    localDeviceUuid: () => DEVICE_UUID,
    log,
    now: () => NOW,
  });

beforeEach(() => {
  store = new FakeStore();
  user = ALICE;
  log = vi.fn<Log>();
});

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const recordAt = (n: number): HistoryRecord => ({
  ...sampleRecord(1),
  id: uuid(n),
  startedAt: NOW - 1_000_000 + n * 1000 - 500,
  finishedAt: NOW - 1_000_000 + n * 1000,
});

describe('as a guest (U4.2)', () => {
  it('returns false / [] / no-op and makes no request', async () => {
    user = null;
    const g = gateway();
    expect(await g.ensureUserAccount()).toBe(false);
    expect(await g.upsertDevice(sampleDevice())).toBe(false);
    expect(await g.uploadTransfer(sampleRecord(1))).toBe(false);
    expect(await g.fetchTransfers()).toEqual([]);
    expect(await g.upsertPair(samplePair(), DEVICE_UUID)).toBe(false);
    expect(await g.upsertPairs([samplePair()], DEVICE_UUID)).toBe(false);
    expect(await g.deletePair(PEER_UUID, DEVICE_UUID)).toBe(false);
    const h = vi.fn();
    g.onSynced(TRANSFER_ID, h)();
    await expect(g.deleteAllUserData()).rejects.toThrow(/not signed in/);
    expect(store.calls).toEqual([]);
    expect(h).not.toHaveBeenCalled();
  });
});

describe('ensureUserAccount', () => {
  it('creates the users doc once', async () => {
    const g = gateway();
    expect(await g.ensureUserAccount()).toBe(true);
    expect(store.docs.get(userDoc('alice'))).toMatchObject({
      email: ALICE.email,
      displayName: null,
    });
    store.calls.length = 0;
    expect(await g.ensureUserAccount()).toBe(true);
    expect(store.calls).toEqual([`get ${userDoc('alice')}`]);
  });
});

describe('upsertDevice (D4)', () => {
  it('is one merge write with the local createdAt', async () => {
    const device = sampleDevice();
    expect(await gateway().upsertDevice(device)).toBe(true);
    expect(store.calls).toEqual([`set ${deviceDoc('alice', DEVICE_UUID)}`]);
    expect(store.docs.get(deviceDoc('alice', DEVICE_UUID))).toMatchObject({
      label: device.label,
      createdAt: fakeAdapter.fromMillis(device.createdAt),
    });
  });

  it('throws on an invalid device before any request', async () => {
    await expect(
      gateway().upsertDevice({ ...sampleDevice(), label: '' }),
    ).rejects.toThrow(ZodError);
    expect(store.calls).toEqual([]);
  });

  it('resolves false and logs when the write fails', async () => {
    store.failWith = new Error('offline');
    expect(await gateway().upsertDevice(sampleDevice())).toBe(false);
    expect(log).toHaveBeenCalled();
  });
});

describe('uploadTransfer', () => {
  it('writes one document with every file (U4.3)', async () => {
    expect(await gateway().uploadTransfer(sampleRecord(3))).toBe(true);
    const doc = store.docs.get(transferDoc('alice', TRANSFER_ID));
    expect(doc?.files).toHaveLength(3);
  });

  it('throws on an invalid record before any request', async () => {
    await expect(
      gateway().uploadTransfer({ ...sampleRecord(1), fileCount: 9 }),
    ).rejects.toThrow(ZodError);
    expect(store.calls).toEqual([]);
  });

  it('counts permission-denied on an existing id as synced (D10)', async () => {
    const path = transferDoc('alice', TRANSFER_ID);
    store.docs.set(
      path,
      transferToFirestore(sampleRecord(1), fakeAdapter, NOW),
    );
    store.failWith = { code: 'permission-denied' };
    expect(await gateway().uploadTransfer(sampleRecord(1))).toBe(true);
    expect(log).toHaveBeenCalledWith(`transfer ${TRANSFER_ID} already synced`);
  });

  it('accepts React Native Firebase error codes too', async () => {
    store.docs.set(transferDoc('alice', TRANSFER_ID), {});
    store.failWith = { code: 'firestore/permission-denied' };
    expect(await gateway().uploadTransfer(sampleRecord(1))).toBe(true);
  });

  it('is false for permission-denied on a new id', async () => {
    store.failWith = { code: 'permission-denied' };
    expect(await gateway().uploadTransfer(sampleRecord(1))).toBe(false);
  });
});

describe('fetchTransfers', () => {
  beforeEach(async () => {
    const g = gateway();
    for (let n = 1; n <= 120; n++) await g.uploadTransfer(recordAt(n));
  });

  it('pages newest first, HISTORY_PAGE_SIZE by default, with no duplicates', async () => {
    const g = gateway();
    const pages: HistoryRecord[][] = [];
    let after: number | undefined;
    for (;;) {
      const page = await g.fetchTransfers({ startAfterFinishedAt: after });
      if (!page.length) break;
      pages.push(page);
      after = page[page.length - 1].finishedAt;
    }
    expect(pages.map(p => p.length)).toEqual([
      HISTORY_PAGE_SIZE,
      HISTORY_PAGE_SIZE,
      20,
    ]);
    const all = pages.flat();
    expect(new Set(all.map(r => r.id)).size).toBe(120);
    expect(all[0].id).toBe(uuid(120));
    expect(
      all.every((r, i) => i === 0 || all[i - 1].finishedAt > r.finishedAt),
    ).toBe(true);
  });

  it(`caps the limit at ${QUERY_LIMIT_MAX}`, async () => {
    expect(await gateway().fetchTransfers({ limit: 500 })).toHaveLength(
      QUERY_LIMIT_MAX,
    );
  });

  it('marks records with pending writes as not synced', async () => {
    store.pending.add(transferDoc('alice', uuid(120)));
    const [newest, next] = await gateway().fetchTransfers({ limit: 2 });
    expect(newest.synced).toBe(false);
    expect(next.synced).toBe(true);
  });
});

describe('pairs', () => {
  it('upsertPairs splits into batches of at most 500 (D5)', async () => {
    const pairs = Array.from({ length: 1200 }, (_, i) => ({
      ...samplePair(),
      peerUuid: uuid(i),
    }));
    expect(await gateway().upsertPairs(pairs, DEVICE_UUID)).toBe(true);
    expect(store.batchSizes).toEqual([500, 500, 200]);
  });

  it('upsertPair and deletePair (UC-9)', async () => {
    const g = gateway();
    const path = pairDoc('alice', DEVICE_UUID, PEER_UUID);
    expect(await g.upsertPair(samplePair(), DEVICE_UUID)).toBe(true);
    expect(store.docs.has(path)).toBe(true);
    expect(await g.deletePair(PEER_UUID, DEVICE_UUID)).toBe(true);
    expect(store.docs.has(path)).toBe(false);
  });
});

describe('onSynced (U4.6)', () => {
  it('calls the handler once, when the write is confirmed', async () => {
    const path = transferDoc('alice', TRANSFER_ID);
    const h = vi.fn();
    gateway().onSynced(TRANSFER_ID, h);
    store.pending.add(path);
    await gateway().uploadTransfer(sampleRecord(1));
    expect(h).not.toHaveBeenCalled();
    store.confirm(path);
    store.confirm(path);
    expect(h).toHaveBeenCalledTimes(1);
  });

  it('stays quiet after unsubscribe', async () => {
    const h = vi.fn();
    gateway().onSynced(TRANSFER_ID, h)();
    await gateway().uploadTransfer(sampleRecord(1));
    expect(h).not.toHaveBeenCalled();
  });
});

describe('deleteAllUserData', () => {
  it('deletes transfers, pairings, pairs, devices, then the users doc, in pages', async () => {
    const g = gateway();
    await g.ensureUserAccount();
    for (let n = 1; n <= 150; n++) await g.uploadTransfer(recordAt(n));
    store.docs.set(pairingDoc('alice', uuid(1)), {});
    await g.upsertDevice(sampleDevice());
    await g.upsertPair(samplePair(), DEVICE_UUID);
    // A pair under a device whose own doc was never written.
    const orphan = pairDoc('alice', uuid(999), PEER_UUID);
    store.docs.set(orphan, {});
    store.calls.length = 0;

    await g.deleteAllUserData();

    const left = [...store.docs.keys()].filter(p =>
      p.startsWith('users/alice'),
    );
    expect(left).toEqual([orphan]); // not listable from a client; purge-user removes it
    expect(store.batchSizes.slice(0, 2)).toEqual([100, 50]);
    expect(store.calls.at(-1)).toBe('batch 1');
    expect(
      store.calls
        .filter(c => c.startsWith('query'))
        .every(c => c.endsWith('(server)')),
    ).toBe(true);
  });

  it('can run again after an interruption', async () => {
    const g = gateway();
    for (let n = 1; n <= 150; n++) await g.uploadTransfer(recordAt(n));
    const batch = store.batch.bind(store);
    let calls = 0;
    store.batch = async ops => {
      if (++calls === 2) throw new Error('connection lost');
      return batch(ops);
    };
    await expect(g.deleteAllUserData()).rejects.toThrow('connection lost');
    expect([...store.docs.keys()].length).toBe(50);
    await g.deleteAllUserData();
    expect([...store.docs.keys()]).toEqual([]);
  });
});

describe('uploadPairing', () => {
  const pairing: PairingRecord = {
    id: TRANSFER_ID,
    deviceUuid: DEVICE_UUID,
    peerUuid: PEER_UUID,
    peerLabel: ' Pixel 8 ',
    peerPlatform: 'android',
    role: 'sender',
    outcome: 'paired',
    at: NOW,
  };

  it('writes users/{uid}/pairings/{id}, label trimmed, `at` a timestamp', async () => {
    expect(await gateway().uploadPairing(pairing)).toBe(true);
    expect(store.docs.get(pairingDoc('alice', TRANSFER_ID))).toEqual({
      deviceUuid: DEVICE_UUID,
      peerUuid: PEER_UUID,
      peerLabel: 'Pixel 8',
      peerPlatform: 'android',
      role: 'sender',
      outcome: 'paired',
      at: fakeAdapter.fromMillis(NOW),
    });
  });

  it('writes nothing without a session', async () => {
    user = null;
    expect(await gateway().uploadPairing(pairing)).toBe(false);
    expect(store.calls).toEqual([]);
  });
});
