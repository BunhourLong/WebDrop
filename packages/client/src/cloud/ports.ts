/**
 * What CloudGateway and SessionManager need from a Firebase SDK. Each app
 * implements these over its own SDK (apps/web: `firebase`, apps/app:
 * `@react-native-firebase/*`), so the logic here is written and tested once.
 * Paths are strings from `@webdrop/shared/firestore` paths.
 */
import type {
  DocumentFields,
  TimestampAdapter,
} from '@webdrop/shared/firestore';

export type WriteOp =
  | { type: 'set'; path: string; data: DocumentFields; merge?: boolean }
  | { type: 'delete'; path: string };

export type DocSnapshot = {
  id: string;
  data: DocumentFields;
  /** `metadata.hasPendingWrites`: a local write the server hasn't confirmed. */
  pending: boolean;
};

export type PageQuery = {
  orderBy?: { field: string; direction: 'asc' | 'desc' };
  /** A value of the `orderBy` field to start after (an SDK Timestamp). */
  startAfter?: unknown;
  limit: number;
};

export interface FirestorePort {
  readonly ts: TimestampAdapter<unknown, unknown>;
  /**
   * One write. Resolves when the server confirms it; while offline it is
   * queued (and survives restarts) and the promise waits.
   */
  set(path: string, data: DocumentFields, merge?: boolean): Promise<void>;
  /** At most 500 ops, committed atomically; resolves on the server commit. */
  batch(ops: WriteOp[]): Promise<void>;
  /** From the server, never the cache. Null if it doesn't exist. */
  getFromServer(path: string): Promise<DocumentFields | null>;
  /**
   * One document for a screen: from the server when online, the cache when
   * offline. Null if it doesn't exist.
   */
  get(path: string): Promise<DocSnapshot | null>;
  /**
   * One page. By default from the server when online and the cache when
   * offline; `fromServer` never reads the cache (deletion must see it all).
   */
  query(
    collectionPath: string,
    q: PageQuery,
    opts?: { fromServer?: boolean },
  ): Promise<DocSnapshot[]>;
  /**
   * Live snapshots of one document, metadata changes included; `null` while
   * it doesn't exist. Returns an unsubscribe function.
   */
  watch(
    path: string,
    onSnapshot: (snap: DocSnapshot | null) => void,
  ): () => void;
  waitForPendingWrites(): Promise<void>;
  /** Drops the local cache. The port must be usable again afterwards. */
  clearLocalCache(): Promise<void>;
}

/**
 * `email` is null for an anonymous user (every device starts as one).
 * `isAnonymous` is what tells SessionManager to link the guest instead of
 * replacing it, so its uid — and all data under it — survives sign-in.
 */
export type AuthUser = {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  isAnonymous: boolean;
};

export interface AuthPort {
  /** Resolves once a persisted session has been restored (or not). */
  ready(): Promise<void>;
  currentUser(): AuthUser | null;
  /** A new anonymous account; email sign-in can link it later. */
  signInAnonymously(): Promise<AuthUser>;
  signUp(email: string, password: string): Promise<AuthUser>;
  signIn(email: string, password: string): Promise<AuthUser>;
  /**
   * Links the signed-in anonymous guest to an email/password account. The
   * uid stays the same, so devices, pairs and history stay with it.
   */
  linkWithEmail(email: string, password: string): Promise<AuthUser>;
  /** Links the anonymous guest to Google; the uid stays the same. */
  linkWithGoogle(): Promise<AuthUser>;
  /** Links the anonymous guest to Apple; the uid stays the same. */
  linkWithApple(): Promise<AuthUser>;
  /** Signs in to an existing Google account (when already not a guest). */
  signInWithGoogle(): Promise<AuthUser>;
  /** Signs in to an existing Apple account (when already not a guest). */
  signInWithApple(): Promise<AuthUser>;
  signOut(): Promise<void>;
  /** Re-checks the current user's password, as deleting needs a fresh login. */
  reauthenticate(password: string): Promise<void>;
  /** Deletes the signed-in Auth user; it is signed out after. */
  deleteCurrentUser(): Promise<void>;
}

/** The error code Firebase SDKs put on errors (`auth/...`, `permission-denied`). */
export function errorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null || !('code' in err)) return;
  return typeof err.code === 'string' ? err.code : undefined;
}

/** Web says `permission-denied`; React Native Firebase `firestore/permission-denied`. */
export const isPermissionDenied = (err: unknown) =>
  /(^|\/)permission-denied$/.test(errorCode(err) ?? '');
