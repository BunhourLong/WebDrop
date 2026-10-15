/**
 * The React Native Firebase ports with the native modules mocked: SDK calls,
 * timestamp mapping and the guest rules. Real devices: see the manual
 * checklist in firebase/README.md.
 */
import { createCloud, type Storage } from '@webdrop/client';
import { DEVICE_KEY } from '@webdrop/client';
import { HISTORY_PAGE_SIZE } from '@webdrop/shared/firestore';
import { sampleRecord } from '@webdrop/shared/firestore/testData';
import * as rnfbApp from '@react-native-firebase/app';
import * as rnfbAuth from '@react-native-firebase/auth';
import * as rnfb from '@react-native-firebase/firestore';
import { createNativeFirebase, nativeTimestamps } from './client';

jest.mock('@react-native-firebase/app', () => ({
  getApps: jest.fn(() => [{ name: '[DEFAULT]' }]),
}));

jest.mock('@react-native-firebase/auth', () => {
  const auth: { currentUser: { uid: string; email: string } | null } = {
    currentUser: null,
  };
  return {
    getAuth: jest.fn(() => auth),
    connectAuthEmulator: jest.fn(),
    onAuthStateChanged: jest.fn((_a, cb: () => void) => {
      cb();
      return jest.fn();
    }),
    createUserWithEmailAndPassword: jest.fn(),
    signInWithEmailAndPassword: jest.fn(),
    signOut: jest.fn(),
    reauthenticateWithCredential: jest.fn(),
    deleteUser: jest.fn(),
    EmailAuthProvider: { credential: jest.fn() },
  };
});

jest.mock('@react-native-firebase/firestore', () => {
  class Timestamp {
    millis = 0;
    static fromMillis(millis: number) {
      return Object.assign(new Timestamp(), { millis });
    }
    toMillis() {
      return this.millis;
    }
  }
  return {
    Timestamp,
    getFirestore: jest.fn(() => 'db'),
    connectFirestoreEmulator: jest.fn(),
    doc: jest.fn((_db: string, path: string) => ({ path })),
    collection: jest.fn((_db: string, path: string) => ({ path })),
    setDoc: jest.fn(async () => {}),
    writeBatch: jest.fn(),
    getDoc: jest.fn(),
    getDocFromServer: jest.fn(),
    getDocs: jest.fn(),
    getDocsFromServer: jest.fn(),
    query: jest.fn((ref: unknown, ...constraints: unknown[]) => ({
      ref,
      constraints,
    })),
    orderBy: jest.fn((field: string, dir: string) => ['orderBy', field, dir]),
    startAfter: jest.fn((v: unknown) => ['startAfter', v]),
    limit: jest.fn((n: number) => ['limit', n]),
    onSnapshot: jest.fn(),
    waitForPendingWrites: jest.fn(async () => {}),
    terminate: jest.fn(async () => {}),
    clearPersistence: jest.fn(async () => {}),
    serverTimestamp: jest.fn(() => 'SERVER_TIMESTAMP'),
  };
});

const DEVICE_UUID = '0b6f1c4e-3d2a-4f5b-8c7d-1e2f3a4b5c6d';
const auth = rnfbAuth.getAuth() as unknown as {
  currentUser: { uid: string; email: string } | null;
};
const fs = jest.mocked(rnfb);

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getString: k => map.get(k),
    set: (k, v) => {
      map.set(k, v);
    },
    delete: k => {
      map.delete(k);
    },
    clearAll: () => map.clear(),
  };
}

function cloud() {
  const firebase = createNativeFirebase()!;
  const storage = memoryStorage();
  storage.set(
    DEVICE_KEY,
    JSON.stringify({
      uuid: DEVICE_UUID,
      label: 'Pixel 7',
      platform: 'android',
      createdAt: 1000,
    }),
  );
  return {
    firebase,
    cloud: createCloud({
      store: firebase.store,
      auth: firebase.authPort,
      storage,
      isOnline: () => true,
      log: () => {},
    }),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  auth.currentUser = null;
});

test('without google-services.json there is no cloud', () => {
  jest.mocked(rnfbApp.getApps).mockReturnValueOnce([]);
  expect(createNativeFirebase()).toBeNull();
  expect(fs.getFirestore).not.toHaveBeenCalled();
});

test('connects both emulators when asked', () => {
  createNativeFirebase({ emulatorHost: '10.0.2.2' });
  expect(rnfbAuth.connectAuthEmulator).toHaveBeenCalledWith(
    auth,
    'http://10.0.2.2:9099',
  );
  expect(fs.connectFirestoreEmulator).toHaveBeenCalledWith(
    'db',
    '10.0.2.2',
    8080,
  );
});

test('timestamps map to and from epoch ms', () => {
  const t = nativeTimestamps.fromMillis(42);
  expect(nativeTimestamps.toMillis(t)).toBe(42);
  expect(() => nativeTimestamps.toMillis(42)).toThrow(TypeError);
});

test('a guest uploads nothing (U4.2)', async () => {
  const { cloud: c } = cloud();
  expect(await c.gateway.uploadTransfer(sampleRecord(1))).toBe(false);
  expect(
    await c.gateway.upsertDevice({
      deviceUuid: DEVICE_UUID,
      label: 'P',
      platform: 'android',
      createdAt: 1,
      lastSeenAt: 2,
    }),
  ).toBe(false);
  expect(fs.setDoc).not.toHaveBeenCalled();
});

test('signed in: the device is one merge write with the local createdAt (D4)', async () => {
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  fs.getDocs.mockResolvedValue({ docs: [] } as never); // start() pulls too
  const { cloud: c } = cloud();
  await c.session.start();
  expect(fs.setDoc).toHaveBeenCalledWith(
    { path: `users/u1/devices/${DEVICE_UUID}` },
    expect.objectContaining({
      label: 'Pixel 7',
      createdAt: rnfb.Timestamp.fromMillis(1000),
    }),
    { merge: true },
  );
});

test('a transfer is written with the server timestamp and only the stored fields', async () => {
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  const { cloud: c } = cloud();
  const record = {
    ...sampleRecord(2),
    startedAt: Date.now() - 1000,
    finishedAt: Date.now(),
  };
  expect(await c.gateway.uploadTransfer(record)).toBe(true);
  const [ref, data] = fs.setDoc.mock.calls[0] as unknown as [
    unknown,
    Record<string, unknown>,
  ];
  expect(ref).toEqual({ path: `users/u1/transfers/${record.id}` });
  expect(data.uploadedAt).toBe('SERVER_TIMESTAMP');
  expect(data.files).toHaveLength(2);
  expect(data).not.toHaveProperty('synced');
});

test('firestore/permission-denied on an existing transfer counts as synced (D10)', async () => {
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  const { cloud: c } = cloud();
  fs.setDoc.mockRejectedValueOnce({ code: 'firestore/permission-denied' });
  fs.getDocFromServer.mockResolvedValueOnce({
    exists: () => true,
    data: () => ({}),
  } as never);
  const record = {
    ...sampleRecord(1),
    startedAt: Date.now() - 1000,
    finishedAt: Date.now(),
  };
  expect(await c.gateway.uploadTransfer(record)).toBe(true);
});

test('history: newest first, a page, after a cursor; pending writes are not synced', async () => {
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  const { cloud: c } = cloud();
  const record = { ...sampleRecord(1), startedAt: 1000, finishedAt: 2000 };
  const stored = {
    ...record,
    startedAt: rnfb.Timestamp.fromMillis(1000),
    finishedAt: rnfb.Timestamp.fromMillis(2000),
    uploadedAt: null,
  };
  fs.getDocs.mockResolvedValueOnce({
    docs: [
      {
        id: record.id,
        data: () => stored,
        metadata: { hasPendingWrites: true },
      },
    ],
  } as never);

  const [read] = await c.gateway.fetchTransfers({ startAfterFinishedAt: 5000 });

  expect(fs.query).toHaveBeenCalledWith(
    { path: 'users/u1/transfers' },
    ['orderBy', 'finishedAt', 'desc'],
    ['startAfter', rnfb.Timestamp.fromMillis(5000)],
    ['limit', HISTORY_PAGE_SIZE],
  );
  expect(read).toMatchObject({
    id: record.id,
    finishedAt: 2000,
    synced: false,
  });
  expect(read.uploadedAt).toBeUndefined();
});

test('clearing the cache terminates first, then clears persistence', async () => {
  const { firebase } = cloud();
  await firebase.store.clearLocalCache();
  expect(fs.terminate.mock.invocationCallOrder[0]).toBeLessThan(
    fs.clearPersistence.mock.invocationCallOrder[0],
  );
});

test('ready() unsubscribes whether the first auth event is sync or async', async () => {
  const unsubscribe = jest.fn();
  let fire: () => void = () => {};
  jest.mocked(rnfbAuth.onAuthStateChanged).mockImplementationOnce(((
    _a: unknown,
    cb: () => void,
  ) => {
    fire = cb;
    return unsubscribe;
  }) as never);
  const ready = createNativeFirebase()!.authPort.ready();
  expect(unsubscribe).not.toHaveBeenCalled();
  fire();
  await ready;
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});
