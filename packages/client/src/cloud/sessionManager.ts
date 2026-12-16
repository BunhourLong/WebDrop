/**
 * SessionManager (Report Table 19 + FIRESTORE_SETUP 2.4): sign-up, sign-in,
 * sign-out and account deletion. A device without a session is a guest and
 * keeps everything local.
 */
import type { DeviceIdentity, TrustedPair } from '@webdrop/shared/firestore';
import type { CloudGateway } from './cloudGateway';
import {
  errorCode,
  type AuthPort,
  type AuthUser,
  type FirestorePort,
} from './ports';

export type Session = AuthUser;

export type SessionErrorCode =
  | 'invalid-credentials'
  | 'email-in-use'
  | 'weak-password'
  | 'invalid-email'
  | 'offline'
  | 'too-many-requests'
  | 'not-signed-in'
  | 'cancelled'
  | 'unknown';

/** A failure with a message fit to show as is. */
export class SessionError extends Error {
  constructor(
    readonly code: SessionErrorCode,
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'SessionError';
  }
}

const WRONG_LOGIN: [SessionErrorCode, string] = [
  'invalid-credentials',
  'Wrong email or password.',
];
const AUTH_ERRORS: Record<string, [SessionErrorCode, string]> = {
  'auth/invalid-credential': WRONG_LOGIN,
  'auth/invalid-login-credentials': WRONG_LOGIN,
  'auth/wrong-password': WRONG_LOGIN,
  'auth/user-not-found': WRONG_LOGIN,
  'auth/email-already-in-use': [
    'email-in-use',
    'An account with this email already exists.',
  ],
  'auth/weak-password': [
    'weak-password',
    'Use a password of at least 6 characters.',
  ],
  'auth/invalid-email': ['invalid-email', 'That email address is not valid.'],
  'auth/network-request-failed': [
    'offline',
    "Can't reach the server. Check your connection.",
  ],
  'auth/too-many-requests': [
    'too-many-requests',
    'Too many attempts. Try again later.',
  ],
  'auth/popup-blocked': [
    'unknown',
    'The browser blocked the sign-in window. Allow popups for this site and try again.',
  ],
  'auth/popup-closed-by-user': [
    'unknown',
    'The sign-in window closed before it finished.',
  ],
  'auth/cancelled-popup-request': [
    'unknown',
    'Another sign-in window is already open.',
  ],
  'auth/unauthorized-domain': [
    'unknown',
    'This domain is not allowed for sign-in. Add it in Firebase Authentication settings.',
  ],
  'auth/operation-not-allowed': [
    'unknown',
    'That sign-in provider is not enabled in Firebase.',
  ],
  'auth/configuration-not-found': [
    'unknown',
    'Firebase Authentication is not configured for this project.',
  ],
  'auth/invalid-api-key': [
    'unknown',
    'The Firebase API key in apps/web/.env is not valid.',
  ],
  'auth/account-exists-with-different-credential': [
    'email-in-use',
    'An account already exists with this email using another sign-in method.',
  ],
  'auth/credential-already-in-use': [
    'email-in-use',
    'That account is already linked to another WebDrop account.',
  ],
  'auth/cancelled': ['cancelled', 'Sign-in was cancelled.'],
  'auth/missing-id-token': [
    'unknown',
    "Sign-in didn't return an ID token. Try again.",
  ],
  'auth/play-services-unavailable': [
    'unknown',
    'Google Play Services is missing or out of date. Update it and try again.',
  ],
  'auth/google-configuration': [
    'unknown',
    "Google Sign-In isn't set up correctly for this app.",
  ],
  'auth/apple-unavailable': [
    'unknown',
    'Sign in with Apple is only available on iOS.',
  ],
};

export function toSessionError(err: unknown): SessionError {
  if (err instanceof SessionError) return err;
  const known = AUTH_ERRORS[errorCode(err) ?? ''];
  return known
    ? new SessionError(known[0], known[1], err)
    : new SessionError('unknown', 'Something went wrong. Try again.', err);
}

export type DeleteAccountResult = {
  /**
   * Also wipes this device's guest data (trusted pairs, history). The UI asks
   * the user first; calling it is optional.
   */
  clearGuestData(): void;
};

export interface SessionManager {
  /**
   * On app start: waits for a persisted session and, if there is one, makes
   * sure the users doc exists and refreshes the device doc (D4). Without one
   * it signs in anonymously and syncs as after a sign-in, so every device
   * reaches the cloud with no account (user decision, Oct 15).
   */
  start(): Promise<void>;
  /**
   * A guest is linked, not replaced, so its uid and cloud data survive. An
   * existing non-guest session creates a separate account.
   */
  signUp(email: string, password: string): Promise<Session>;
  /**
   * Then ensures the users doc, upserts the device and uploads local pairs
   * (D5). A guest is linked to the credentials, keeping its uid.
   */
  signIn(email: string, password: string): Promise<Session>;
  /** Google sign-in: links a guest, or signs in to an existing account. */
  signInWithGoogle(): Promise<Session>;
  /** Apple sign-in: links a guest, or signs in to an existing account. */
  signInWithApple(): Promise<Session>;
  /** The device is a guest again; local data stays. */
  signOut(): Promise<void>;
  isSignedIn(): boolean;
  currentSession(): Session | null;
  /**
   * Refuses offline before touching anything, re-authenticates, flushes
   * pending writes, deletes all cloud data, then the Auth user (last), then
   * the local Firestore cache. Running it again after an interruption
   * finishes the job.
   */
  deleteAccount(password: string): Promise<DeleteAccountResult>;
}

export type SessionManagerOptions = {
  auth: AuthPort;
  store: FirestorePort;
  gateway: CloudGateway;
  /** This install's identity; undefined before the first launch saved it. */
  localDevice: () => Omit<DeviceIdentity, 'lastSeenAt'> | undefined;
  /** The guest's trusted pairs, uploaded on sign-in (D5). Never history. */
  localPairs: () => TrustedPair[];
  clearGuestData: () => void;
  /** Saves the cloud's pairs of this device into local storage. */
  saveToLocal?: (pairs: TrustedPair[]) => void;
  isOnline: () => boolean;
  log?: (message: string, err?: unknown) => void;
  now?: () => number;
};

export function createSessionManager({
  auth,
  store,
  gateway,
  localDevice,
  localPairs,
  clearGuestData,
  saveToLocal,
  isOnline,
  log = (message, err) => console.warn(`[session] ${message}`, err ?? ''),
  now = Date.now,
}: SessionManagerOptions): SessionManager {
  /** Each step logs and carries on: the session is valid either way. */
  async function syncAfterSignIn() {
    await gateway.ensureUserAccount();
    const device = localDevice();
    if (!device) return;
    await gateway.upsertDevice({ ...device, lastSeenAt: now() });
    const pairs = localPairs();
    if (pairs.length) await gateway.upsertPairs(pairs, device.deviceUuid);
    await pull(device.deviceUuid);
  }

  /** Local storage is a cache of the cloud: bring this device's data down. */
  async function pull(deviceUuid: string) {
    if (!saveToLocal) return;
    saveToLocal(await gateway.fetchPairs(deviceUuid));
  }

  /** The device is on the anonymous account every install starts with. */
  const isGuest = () => auth.currentUser()?.isAnonymous === true;

  /** Firebase says the credential is already an account: link cannot win. */
  const LINK_IN_USE = new Set([
    'auth/email-already-in-use',
    'auth/credential-already-in-use',
  ]);

  /**
   * A guest is linked when the credential is new. If it already belongs to an
   * account, sign in to that account instead; the guest's local pairs are
   * uploaded by the sync that follows.
   */
  async function linkOrSignIn(
    link: () => Promise<AuthUser>,
    signIn: () => Promise<AuthUser>,
  ): Promise<AuthUser> {
    try {
      return await link();
    } catch (err) {
      if (!LINK_IN_USE.has(errorCode(err) ?? '')) throw err;
      return signIn();
    }
  }

  async function authenticate(run: () => Promise<AuthUser>) {
    let user: AuthUser;
    try {
      user = await run();
    } catch (err) {
      throw toSessionError(err);
    }
    await syncAfterSignIn().catch(err => log('sync after sign-in failed', err));
    return user;
  }

  return {
    async start() {
      await auth.ready();
      if (!auth.currentUser()) {
        await authenticate(() => auth.signInAnonymously());
        return;
      }
      const device = localDevice();
      await gateway.ensureUserAccount();
      if (!device) return;
      await gateway.upsertDevice({ ...device, lastSeenAt: now() });
      await pull(device.deviceUuid);
    },

    signUp: (email, password) =>
      authenticate(() =>
        isGuest()
          ? auth.linkWithEmail(email.trim(), password)
          : auth.signUp(email.trim(), password),
      ),

    signIn: (email, password) =>
      authenticate(() =>
        isGuest()
          ? linkOrSignIn(
              () => auth.linkWithEmail(email.trim(), password),
              () => auth.signIn(email.trim(), password),
            )
          : auth.signIn(email.trim(), password),
      ),

    signInWithGoogle: () =>
      authenticate(() =>
        isGuest()
          ? linkOrSignIn(
              () => auth.linkWithGoogle(),
              () => auth.signInWithGoogle(),
            )
          : auth.signInWithGoogle(),
      ),

    signInWithApple: () =>
      authenticate(() =>
        isGuest()
          ? linkOrSignIn(
              () => auth.linkWithApple(),
              () => auth.signInWithApple(),
            )
          : auth.signInWithApple(),
      ),

    async signOut() {
      await auth.signOut();
    },

    isSignedIn: () => auth.currentUser() !== null,
    currentSession: () => auth.currentUser(),

    async deleteAccount(password) {
      if (!isOnline()) {
        throw new SessionError(
          'offline',
          'You need to be online to delete your account. Nothing was deleted.',
        );
      }
      // Signed out already: a previous run deleted the Auth user and was cut
      // off before the cache was cleared.
      if (auth.currentUser()) {
        try {
          await auth.reauthenticate(password);
        } catch (err) {
          throw toSessionError(err);
        }
        await store.waitForPendingWrites();
        await gateway.deleteAllUserData();
        await auth.deleteCurrentUser();
      }
      await store.clearLocalCache();
      await auth
        .signOut()
        .catch(err => log('sign-out after delete failed', err));
      return { clearGuestData };
    },
  };
}
