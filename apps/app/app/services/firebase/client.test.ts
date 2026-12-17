/**
 * The React Native Firebase ports with the native modules mocked: SDK calls,
 * timestamp mapping and the guest rules. Real devices: see the manual
 * checklist in firebase/README.md.
 */
import { Platform } from 'react-native';
import { createCloud, type Storage } from '@webdrop/client';
import { DEVICE_KEY } from '@webdrop/client';
import { HISTORY_PAGE_SIZE } from '@webdrop/shared/firestore';
import { sampleRecord } from '@webdrop/shared/firestore/testData';
import * as rnfbApp from '@react-native-firebase/app';
import * as rnfbAuth from '@react-native-firebase/auth';
import * as rnfb from '@react-native-firebase/firestore';
import * as googleSignIn from 'react-native-nitro-google-signin';
import * as appleAuthModule from '@invertase/react-native-apple-authentication';
import { createNativeFirebase, nativeTimestamps } from './client';

jest.mock('@react-native-firebase/app', () => ({
  getApps: jest.fn(() => [{ name: '[DEFAULT]' }]),
}));

jest.mock('@react-native-firebase/auth', () => {
  type MockUser = {
    uid: string;
    email: string | null;
    displayName?: string | null;
    photoURL?: string | null;
    isAnonymous?: boolean;
  };
  const auth: { currentUser: MockUser | null } = {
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
    linkWithCredential: jest.fn(),
    signInWithCredential: jest.fn(),
    signOut: jest.fn(),
    reauthenticateWithCredential: jest.fn(),
    deleteUser: jest.fn(),
    EmailAuthProvider: { credential: jest.fn() },
    GoogleAuthProvider: {
      credential: jest.fn((idToken: string) => ({
        providerId: 'google.com',
        idToken,
      })),
    },
    OAuthProvider: jest.fn((providerId: string) => ({
      providerId,
      credential: (params: Record<string, unknown>) => ({
        providerId,
        params,
      }),
    })),
  };
});

jest.mock('react-native-nitro-google-signin', () => ({
  GoogleOneTapSignIn: {
    configure: jest.fn(),
    checkPlayServices: jest.fn(async () => {}),
    signIn: jest.fn(),
    createAccount: jest.fn(),
    presentExplicitSignIn: jest.fn(),
    signOut: jest.fn(async () => {}),
  },
  isSuccessResponse: (r: { type?: string; data?: unknown }) =>
    r?.type === 'success' && r.data != null,
  isNoSavedCredentialFoundResponse: (r: { type?: string }) =>
    r?.type === 'noSavedCredentialFound',
  isCancelledResponse: (r: { type?: string }) => r?.type === 'cancelled',
  isErrorWithCode: (e: unknown): e is { code: string; message: string } => {
    if (typeof e !== 'object' || e === null) return false;
    const c = e as { code?: unknown; message?: unknown };
    return typeof c.code === 'string' && typeof c.message === 'string';
  },
  statusCodes: {
    ONE_TAP_START_FAILED: 'ONE_TAP_START_FAILED',
    PLAY_SERVICES_NOT_AVAILABLE: 'PLAY_SERVICES_NOT_AVAILABLE',
    IN_PROGRESS: 'IN_PROGRESS',
    SIGN_IN_REQUIRED: 'SIGN_IN_REQUIRED',
    SIGN_IN_CANCELLED: 'SIGN_IN_CANCELLED',
    DEVELOPER_ERROR: 'DEVELOPER_ERROR',
    SIGN_OUT_FAILED: 'SIGN_OUT_FAILED',
    REVOKE_ACCESS_FAILED: 'REVOKE_ACCESS_FAILED',
  },
}));

jest.mock('@invertase/react-native-apple-authentication', () => ({
  appleAuth: {
    performRequest: jest.fn(),
    getCredentialStateForUser: jest.fn(),
    Error: {
      UNKNOWN: '1000',
      CANCELED: '1001',
      INVALID_RESPONSE: '1002',
      NOT_HANDLED: '1003',
      FAILED: '1004',
    },
    Operation: { IMPLICIT: 0, LOGIN: 1, REFRESH: 2, LOGOUT: 3 },
    Scope: { EMAIL: 0, FULL_NAME: 1 },
  },
}));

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
  currentUser: {
    uid: string;
    email: string | null;
    displayName?: string | null;
    photoURL?: string | null;
    isAnonymous?: boolean;
  } | null;
};
const fs = jest.mocked(rnfb);
const google = jest.mocked(googleSignIn.GoogleOneTapSignIn);
const apple = jest.mocked(appleAuthModule.appleAuth);
const rnfbAuthMock = jest.mocked(rnfbAuth);

const googleSuccess = (idToken = 'google-id-token') =>
  ({ type: 'success', data: { idToken } } as never);
const noSavedCredential = {
  type: 'noSavedCredentialFound',
  data: null,
} as never;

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

const initialPlatform = Platform.OS;

beforeEach(() => {
  jest.clearAllMocks();
  auth.currentUser = null;
  Platform.OS = 'ios';
  google.configure.mockReset();
  google.checkPlayServices.mockReset().mockResolvedValue(undefined);
  google.signIn.mockReset();
  google.createAccount.mockReset();
  google.presentExplicitSignIn.mockReset();
  google.signOut.mockReset().mockResolvedValue(undefined);
  apple.performRequest.mockReset();
  apple.getCredentialStateForUser.mockReset();
  rnfbAuthMock.linkWithCredential.mockReset();
  rnfbAuthMock.signInWithCredential.mockReset();
});

afterAll(() => {
  Platform.OS = initialPlatform;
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

test('linkWithGoogle links the guest with the id token credential', async () => {
  const guest = { uid: 'guest-1', email: null, isAnonymous: true };
  auth.currentUser = guest;
  google.signIn.mockResolvedValue(googleSuccess('google-id-token'));
  rnfbAuthMock.linkWithCredential.mockResolvedValue({
    user: {
      uid: 'guest-1',
      email: 'google@webdrop.test',
      displayName: 'Google User',
      photoURL: null,
      isAnonymous: false,
    },
  } as never);
  const { authPort } = createNativeFirebase()!;

  const user = await authPort.linkWithGoogle();

  expect(user).toMatchObject({
    uid: 'guest-1',
    email: 'google@webdrop.test',
    isAnonymous: false,
  });
  expect(google.configure).toHaveBeenCalledWith({ webClientId: 'autoDetect' });
  expect(google.checkPlayServices).not.toHaveBeenCalled();
  expect(rnfbAuth.GoogleAuthProvider.credential).toHaveBeenCalledWith(
    'google-id-token',
  );
  expect(rnfbAuth.linkWithCredential).toHaveBeenCalledWith(guest, {
    providerId: 'google.com',
    idToken: 'google-id-token',
  });
  expect(rnfbAuth.signInWithCredential).not.toHaveBeenCalled();
});

test('signInWithGoogle signs in to an existing account and configures once', async () => {
  auth.currentUser = { uid: 'old-uid', email: 'old@webdrop.test' };
  google.signIn.mockResolvedValue(googleSuccess('google-id-token-2'));
  rnfbAuthMock.signInWithCredential.mockResolvedValue({
    user: {
      uid: 'google-1',
      email: 'google@webdrop.test',
      displayName: 'Google User',
      photoURL: null,
      isAnonymous: false,
    },
  } as never);
  const { authPort } = createNativeFirebase()!;

  const user = await authPort.signInWithGoogle();
  await authPort.signInWithGoogle();

  expect(user).toMatchObject({ uid: 'google-1', email: 'google@webdrop.test' });
  expect(google.configure).toHaveBeenCalledTimes(1);
  expect(google.configure.mock.invocationCallOrder[0]).toBeLessThan(
    google.signIn.mock.invocationCallOrder[0],
  );
  expect(rnfbAuth.signInWithCredential).toHaveBeenLastCalledWith(auth, {
    providerId: 'google.com',
    idToken: 'google-id-token-2',
  });
  expect(rnfbAuth.linkWithCredential).not.toHaveBeenCalled();
});

test('Google sign-in falls back signIn -> createAccount -> presentExplicitSignIn', async () => {
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  google.signIn.mockResolvedValue(noSavedCredential);
  google.createAccount.mockResolvedValue(noSavedCredential);
  google.presentExplicitSignIn.mockResolvedValue(
    googleSuccess('explicit-token'),
  );
  rnfbAuthMock.signInWithCredential.mockResolvedValue({
    user: { uid: 'u1', email: 'a@webdrop.test' },
  } as never);
  const { authPort } = createNativeFirebase()!;

  await authPort.signInWithGoogle();

  expect(google.signIn.mock.invocationCallOrder[0]).toBeLessThan(
    google.createAccount.mock.invocationCallOrder[0],
  );
  expect(google.createAccount.mock.invocationCallOrder[0]).toBeLessThan(
    google.presentExplicitSignIn.mock.invocationCallOrder[0],
  );
  expect(rnfbAuth.GoogleAuthProvider.credential).toHaveBeenCalledWith(
    'explicit-token',
  );
});

test('a Google success without an idToken rejects with auth/missing-id-token', async () => {
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  google.signIn.mockResolvedValue(googleSuccess(''));
  const { authPort } = createNativeFirebase()!;

  await expect(authPort.signInWithGoogle()).rejects.toMatchObject({
    code: 'auth/missing-id-token',
  });
  expect(rnfbAuth.signInWithCredential).not.toHaveBeenCalled();
});

test('Google cancellation maps to auth/cancelled', async () => {
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  google.signIn.mockResolvedValue({ type: 'cancelled', data: null } as never);
  const { authPort } = createNativeFirebase()!;

  await expect(authPort.signInWithGoogle()).rejects.toMatchObject({
    code: 'auth/cancelled',
  });
  expect(google.createAccount).not.toHaveBeenCalled();
  expect(rnfbAuth.signInWithCredential).not.toHaveBeenCalled();
});

test('a thrown Google cancel error maps to auth/cancelled', async () => {
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  google.signIn.mockRejectedValue(
    Object.assign(new Error('cancelled'), {
      code: googleSignIn.statusCodes.SIGN_IN_CANCELLED,
    }) as never,
  );
  const { authPort } = createNativeFirebase()!;

  await expect(authPort.signInWithGoogle()).rejects.toMatchObject({
    code: 'auth/cancelled',
  });
});

test('Android checks Play Services before Google sign-in', async () => {
  Platform.OS = 'android';
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  google.signIn.mockResolvedValue(googleSuccess());
  rnfbAuthMock.signInWithCredential.mockResolvedValue({
    user: { uid: 'u1', email: 'a@webdrop.test' },
  } as never);
  const { authPort } = createNativeFirebase()!;

  await authPort.signInWithGoogle();

  expect(google.checkPlayServices).toHaveBeenCalledTimes(1);
  expect(google.checkPlayServices.mock.invocationCallOrder[0]).toBeLessThan(
    google.signIn.mock.invocationCallOrder[0],
  );
});

test('missing Play Services rejects with auth/play-services-unavailable before sign-in', async () => {
  Platform.OS = 'android';
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  google.checkPlayServices.mockRejectedValueOnce(
    Object.assign(new Error('Play Services missing'), {
      code: googleSignIn.statusCodes.PLAY_SERVICES_NOT_AVAILABLE,
    }) as never,
  );
  const { authPort } = createNativeFirebase()!;

  await expect(authPort.signInWithGoogle()).rejects.toMatchObject({
    code: 'auth/play-services-unavailable',
  });
  expect(google.signIn).not.toHaveBeenCalled();
});

test('Google configuration errors map to auth/google-configuration', async () => {
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  google.configure.mockImplementationOnce(() => {
    throw Object.assign(new Error('not configured'), {
      code: googleSignIn.statusCodes.IN_PROGRESS,
    });
  });
  const { authPort } = createNativeFirebase()!;

  await expect(authPort.signInWithGoogle()).rejects.toMatchObject({
    code: 'auth/google-configuration',
  });
  expect(google.signIn).not.toHaveBeenCalled();

  google.signIn.mockRejectedValueOnce(
    Object.assign(new Error('bad scheme'), {
      code: googleSignIn.statusCodes.DEVELOPER_ERROR,
    }) as never,
  );
  await expect(authPort.signInWithGoogle()).rejects.toMatchObject({
    code: 'auth/google-configuration',
  });
  expect(google.configure).toHaveBeenCalledTimes(2);
});

test('linkWithApple links the guest with OAuthProvider apple.com credential', async () => {
  const guest = { uid: 'guest-1', email: null, isAnonymous: true };
  auth.currentUser = guest;
  apple.performRequest.mockResolvedValue({
    identityToken: 'apple-id-token',
    nonce: 'apple-raw-nonce',
    fullName: { givenName: 'Ada', familyName: 'Lovelace' },
  } as never);
  rnfbAuthMock.linkWithCredential.mockResolvedValue({
    user: {
      uid: 'guest-1',
      email: 'apple@webdrop.test',
      displayName: 'Ada Lovelace',
      photoURL: null,
      isAnonymous: false,
    },
  } as never);
  const { authPort } = createNativeFirebase()!;

  const user = await authPort.linkWithApple();

  expect(user).toMatchObject({
    uid: 'guest-1',
    email: 'apple@webdrop.test',
    isAnonymous: false,
  });
  expect(apple.performRequest).toHaveBeenCalledWith({
    requestedOperation: appleAuthModule.appleAuth.Operation.LOGIN,
    requestedScopes: [
      appleAuthModule.appleAuth.Scope.FULL_NAME,
      appleAuthModule.appleAuth.Scope.EMAIL,
    ],
  });
  expect(rnfbAuth.OAuthProvider).toHaveBeenCalledWith('apple.com');
  expect(rnfbAuth.linkWithCredential).toHaveBeenCalledWith(guest, {
    providerId: 'apple.com',
    params: {
      idToken: 'apple-id-token',
      rawNonce: 'apple-raw-nonce',
      fullName: { givenName: 'Ada', familyName: 'Lovelace' },
    },
  });
  expect(apple.getCredentialStateForUser).not.toHaveBeenCalled();
});

test('signInWithApple signs in to an existing account without fullName', async () => {
  auth.currentUser = { uid: 'old-uid', email: 'old@webdrop.test' };
  apple.performRequest.mockResolvedValue({
    identityToken: 'apple-id-token-2',
    nonce: 'apple-raw-nonce-2',
    fullName: null,
  } as never);
  rnfbAuthMock.signInWithCredential.mockResolvedValue({
    user: {
      uid: 'apple-1',
      email: 'apple@webdrop.test',
      displayName: null,
      photoURL: null,
      isAnonymous: false,
    },
  } as never);
  const { authPort } = createNativeFirebase()!;

  const user = await authPort.signInWithApple();

  expect(user).toMatchObject({ uid: 'apple-1', email: 'apple@webdrop.test' });
  expect(rnfbAuth.OAuthProvider).toHaveBeenCalledWith('apple.com');
  expect(rnfbAuth.signInWithCredential).toHaveBeenCalledWith(auth, {
    providerId: 'apple.com',
    params: {
      idToken: 'apple-id-token-2',
      rawNonce: 'apple-raw-nonce-2',
    },
  });
  expect(rnfbAuth.linkWithCredential).not.toHaveBeenCalled();
});

test('Apple cancellation maps to auth/cancelled', async () => {
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  apple.performRequest.mockRejectedValue({ code: '1001' } as never);
  const { authPort } = createNativeFirebase()!;

  await expect(authPort.signInWithApple()).rejects.toMatchObject({
    code: 'auth/cancelled',
  });
  expect(rnfbAuth.OAuthProvider).not.toHaveBeenCalled();
  expect(rnfbAuth.signInWithCredential).not.toHaveBeenCalled();
});

test('Apple without an identityToken rejects with auth/missing-id-token', async () => {
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test' };
  apple.performRequest.mockResolvedValue({
    identityToken: null,
    nonce: 'apple-raw-nonce',
    fullName: null,
  } as never);
  const { authPort } = createNativeFirebase()!;

  await expect(authPort.linkWithApple()).rejects.toMatchObject({
    code: 'auth/missing-id-token',
  });
  expect(rnfbAuth.linkWithCredential).not.toHaveBeenCalled();
});

test('Apple methods reject on Android without calling the native flow', async () => {
  Platform.OS = 'android';
  auth.currentUser = { uid: 'u1', email: 'a@webdrop.test', isAnonymous: true };
  const { authPort } = createNativeFirebase()!;

  await expect(authPort.linkWithApple()).rejects.toMatchObject({
    code: 'auth/apple-unavailable',
  });
  await expect(authPort.signInWithApple()).rejects.toMatchObject({
    code: 'auth/apple-unavailable',
  });
  expect(apple.performRequest).not.toHaveBeenCalled();
  expect(rnfbAuth.OAuthProvider).not.toHaveBeenCalled();
});

test('signOut signs out Firebase then clears the Google session', async () => {
  const { authPort } = createNativeFirebase()!;

  await expect(authPort.signOut()).resolves.toBeUndefined();

  expect(rnfbAuth.signOut).toHaveBeenCalledWith(auth);
  expect(google.signOut).toHaveBeenCalledTimes(1);
  expect(
    jest.mocked(rnfbAuth.signOut).mock.invocationCallOrder[0],
  ).toBeLessThan(google.signOut.mock.invocationCallOrder[0]);
});

test('a failing Google sign-out is logged without sensitive fields and does not fail signOut', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  google.signOut.mockRejectedValueOnce(
    Object.assign(new Error('sign out failed'), {
      code: 'SIGN_OUT_FAILED',
      accessToken: 'secret-access-token',
      email: 'user@example.com',
    }) as never,
  );
  const { authPort } = createNativeFirebase()!;

  try {
    await expect(authPort.signOut()).resolves.toBeUndefined();
    expect(rnfbAuth.signOut).toHaveBeenCalledWith(auth);
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = warn.mock.calls.flat().map(String).join(' ');
    expect(logged).toContain('Google sign-out failed');
    expect(logged).toContain('SIGN_OUT_FAILED');
    expect(logged).not.toContain('secret-access-token');
    expect(logged).not.toContain('user@example.com');
  } finally {
    warn.mockRestore();
  }
});
