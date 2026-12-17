import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deviceDoc, pairDoc, userDoc } from '@webdrop/shared/firestore';
import {
  DEVICE_UUID,
  NOW,
  PEER_UUID,
  sampleDevice,
  samplePair,
} from '@webdrop/shared/firestore/testData';
import { createCloudGateway } from '../../src/cloud/cloudGateway';
import { FakeAuth, FakeStore } from './fakes';
import {
  SessionError,
  createSessionManager,
  toSessionError,
} from '../../src/cloud/sessionManager';

let store: FakeStore;
let auth: FakeAuth;
let online: boolean;
const clearGuestData = vi.fn();

function session() {
  const gateway = createCloudGateway({
    store,
    user: () => auth.currentUser(),
    log: () => {},
  });
  const { lastSeenAt: _, ...device } = sampleDevice();
  return createSessionManager({
    auth,
    store,
    gateway,
    localDevice: () => device,
    localPairs: () => [samplePair()],
    clearGuestData,
    isOnline: () => online,
    log: () => {},
    now: () => NOW,
  });
}

beforeEach(() => {
  store = new FakeStore();
  auth = new FakeAuth();
  online = true;
  clearGuestData.mockClear();
});

describe('signUp / signIn', () => {
  it('signUp creates the users doc, the device doc and uploads local pairs', async () => {
    const s = session();
    const { uid } = await s.signUp(' alice@webdrop.test ', 'password123');
    expect(s.isSignedIn()).toBe(true);
    expect(s.currentSession()).toMatchObject({
      uid,
      email: 'alice@webdrop.test',
      isAnonymous: false,
    });
    expect(store.docs.has(userDoc(uid))).toBe(true);
    expect(store.docs.has(deviceDoc(uid, DEVICE_UUID))).toBe(true);
    expect(store.docs.has(pairDoc(uid, DEVICE_UUID, PEER_UUID))).toBe(true);
  });

  it('signIn creates a missing users doc (a failed sign-up write)', async () => {
    const s = session();
    const { uid } = await s.signUp('alice@webdrop.test', 'password123');
    store.docs.delete(userDoc(uid));
    await s.signOut();
    await s.signIn('alice@webdrop.test', 'password123');
    expect(store.docs.has(userDoc(uid))).toBe(true);
  });

  it('a wrong password is a clear error and the device stays a guest (U4.5)', async () => {
    const s = session();
    await s.signUp('alice@webdrop.test', 'password123');
    await s.signOut();
    expect(s.isSignedIn()).toBe(false);
    store.calls.length = 0;
    const err = await s.signIn('alice@webdrop.test', 'nope').catch(e => e);
    expect(err).toBeInstanceOf(SessionError);
    expect(err).toMatchObject({
      code: 'invalid-credentials',
      message: 'Wrong email or password.',
    });
    expect(s.isSignedIn()).toBe(false);
    expect(store.calls).toEqual([]);
  });

  it('signUp with a taken email', async () => {
    const s = session();
    await s.signUp('alice@webdrop.test', 'password123');
    await expect(s.signUp('alice@webdrop.test', 'x')).rejects.toMatchObject({
      code: 'email-in-use',
    });
  });

  it('start() refreshes the device doc for a restored session (D4)', async () => {
    const s = session();
    const { uid } = await s.signUp('alice@webdrop.test', 'password123');
    store.docs.clear();
    await s.start();
    expect(store.docs.has(deviceDoc(uid, DEVICE_UUID))).toBe(true);
  });
});

describe('start() without a session (anonymous, Oct 15)', () => {
  it('signs in anonymously and syncs: users doc (no email), device, local pairs', async () => {
    const s = session();
    await s.start();

    const user = s.currentSession();
    expect(user).toMatchObject({ email: null });
    const { uid } = user!;
    expect(store.docs.get(userDoc(uid))).toMatchObject({ email: null });
    expect(store.docs.has(deviceDoc(uid, DEVICE_UUID))).toBe(true);
    expect(store.docs.has(pairDoc(uid, DEVICE_UUID, PEER_UUID))).toBe(true);
  });
});

describe('guest linking', () => {
  it('signIn links the guest instead of replacing its uid', async () => {
    const s = session();
    await s.start();
    const before = s.currentSession()!;
    expect(before.isAnonymous).toBe(true);

    const after = await s.signIn('alice@webdrop.test', 'password123');

    expect(auth.calls).toContain('linkWithEmail');
    expect(after.uid).toBe(before.uid);
    expect(after.isAnonymous).toBe(false);
    expect(store.docs.get(userDoc(after.uid))).toMatchObject({
      email: 'alice@webdrop.test',
    });
    expect(store.docs.has(deviceDoc(after.uid, DEVICE_UUID))).toBe(true);
  });

  it('signUp while a guest links too', async () => {
    const s = session();
    await s.start();
    const before = s.currentSession()!.uid;

    const after = await s.signUp('alice@webdrop.test', 'password123');

    expect(auth.calls).toContain('linkWithEmail');
    expect(after.uid).toBe(before);
  });

  it('signIn falls back to the existing account when the email is taken', async () => {
    auth.accounts.set('alice@webdrop.test', {
      uid: 'existing-uid',
      password: 'password123',
    });
    const s = session();
    await s.start();

    const after = await s.signIn('alice@webdrop.test', 'password123');

    expect(auth.calls).toEqual(
      expect.arrayContaining(['linkWithEmail', 'signIn']),
    );
    expect(after.uid).toBe('existing-uid');
  });

  it('Google sign-in links a guest and keeps its uid', async () => {
    const s = session();
    await s.start();
    const before = s.currentSession()!.uid;

    const after = await s.signInWithGoogle();

    expect(auth.calls).toContain('linkWithGoogle');
    expect(after.uid).toBe(before);
    expect(after.email).toBe('google@webdrop.test');
  });

  it('maps the native cancel code to cancelled', () => {
    expect(toSessionError({ code: 'auth/cancelled' })).toMatchObject({
      code: 'cancelled',
      message: 'Sign-in was cancelled.',
    });
  });

  it('maps provider configuration and availability errors to plain messages', () => {
    expect(
      toSessionError({ code: 'auth/play-services-unavailable' }),
    ).toMatchObject({
      code: 'unknown',
      message:
        'Google Play Services is missing or out of date. Update it and try again.',
    });
    expect(toSessionError({ code: 'auth/apple-unavailable' })).toMatchObject({
      code: 'unknown',
      message: 'Sign in with Apple is only available on iOS.',
    });
    expect(toSessionError({ code: 'auth/google-configuration' })).toMatchObject(
      {
        code: 'unknown',
        message: "Google Sign-In isn't set up correctly for this app.",
      },
    );
    expect(toSessionError({ code: 'auth/missing-id-token' })).toMatchObject({
      code: 'unknown',
      message: "Sign-in didn't return an ID token. Try again.",
    });
  });

  it('keeps the web popup-closed error unchanged', () => {
    expect(toSessionError({ code: 'auth/popup-closed-by-user' })).toMatchObject(
      {
        code: 'unknown',
        message: 'The sign-in window closed before it finished.',
      },
    );
  });

  it('guest Google cancellation does not fall back to sign-in or sync', async () => {
    const s = session();
    await s.start();
    store.calls.length = 0;
    auth.calls.length = 0;
    auth.linkWithGoogle = async () => {
      auth.calls.push('linkWithGoogle');
      throw { code: 'auth/cancelled' };
    };

    const err = await s.signInWithGoogle().catch(e => e);

    expect(err).toBeInstanceOf(SessionError);
    expect(err).toMatchObject({
      code: 'cancelled',
      message: 'Sign-in was cancelled.',
    });
    expect(auth.calls).toEqual(['linkWithGoogle']);
    expect(store.calls).toEqual([]);
  });

  it('guest Apple cancellation does not fall back to sign-in or sync', async () => {
    const s = session();
    await s.start();
    store.calls.length = 0;
    auth.calls.length = 0;
    auth.linkWithApple = async () => {
      auth.calls.push('linkWithApple');
      throw { code: 'auth/cancelled' };
    };

    const err = await s.signInWithApple().catch(e => e);

    expect(err).toBeInstanceOf(SessionError);
    expect(err).toMatchObject({
      code: 'cancelled',
      message: 'Sign-in was cancelled.',
    });
    expect(auth.calls).toEqual(['linkWithApple']);
    expect(store.calls).toEqual([]);
  });
});

describe('deleteAccount', () => {
  it('refuses offline before touching anything (DEL-3)', async () => {
    const s = session();
    await s.signUp('alice@webdrop.test', 'password123');
    online = false;
    store.calls.length = 0;
    auth.calls.length = 0;
    await expect(s.deleteAccount('password123')).rejects.toMatchObject({
      code: 'offline',
    });
    expect(store.calls).toEqual([]);
    expect(auth.calls).toEqual([]);
    expect(s.isSignedIn()).toBe(true);
  });

  it('runs the steps in order, deletes the Auth user last, and offers to clear guest data', async () => {
    const s = session();
    const { uid } = await s.signUp('alice@webdrop.test', 'password123');
    store.calls.length = 0;
    auth.calls.length = 0;

    const result = await s.deleteAccount('password123');

    expect(store.calls[0]).toBe('waitForPendingWrites');
    expect(store.calls.at(-1)).toBe('clearLocalCache');
    expect(auth.calls).toEqual([
      'reauthenticate',
      'deleteCurrentUser',
      'signOut',
    ]);
    expect(
      [...store.docs.keys()].filter(p => p.startsWith(userDoc(uid))),
    ).toEqual([]);
    expect(s.isSignedIn()).toBe(false);
    expect(clearGuestData).not.toHaveBeenCalled();
    result.clearGuestData();
    expect(clearGuestData).toHaveBeenCalledOnce();
  });

  it('a wrong password deletes nothing', async () => {
    const s = session();
    const { uid } = await s.signUp('alice@webdrop.test', 'password123');
    await expect(s.deleteAccount('nope')).rejects.toMatchObject({
      code: 'invalid-credentials',
    });
    expect(store.docs.has(userDoc(uid))).toBe(true);
    expect(s.isSignedIn()).toBe(true);
  });

  it('finishes on a second run after the Auth user is gone (DEL-2 tail)', async () => {
    const s = session();
    await s.signUp('alice@webdrop.test', 'password123');
    const clear = store.clearLocalCache.bind(store);
    store.clearLocalCache = async () => {
      throw new Error('killed');
    };
    await expect(s.deleteAccount('password123')).rejects.toThrow('killed');
    store.clearLocalCache = clear;
    await s.deleteAccount('password123');
    expect(store.calls.at(-1)).toBe('clearLocalCache');
  });
});

describe('deleteAccount without a connectivity check (Android)', () => {
  it('offline re-authentication fails as offline and deletes nothing', async () => {
    const s = session();
    const { uid } = await s.signUp('alice@webdrop.test', 'password123');
    auth.reauthenticate = async () => {
      throw { code: 'auth/network-request-failed' };
    };
    await expect(s.deleteAccount('password123')).rejects.toMatchObject({
      code: 'offline',
    });
    expect(store.docs.has(userDoc(uid))).toBe(true);
    expect(s.isSignedIn()).toBe(true);
  });
});
