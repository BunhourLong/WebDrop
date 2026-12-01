/**
 * Firebase for the native app: React Native Firebase behind the
 * FirestorePort and AuthPort contracts of packages/client. Its modular API
 * mirrors the web SDK, so this follows apps/web/src/services/firebase.
 *
 * Config comes from android/app/google-services.json (Firebase console,
 * gitignored; the Gradle plugin only applies when it exists). Without it no
 * Firebase app exists and `createNativeFirebase()` returns null: the app runs
 * as a guest. Offline persistence is on by default; leave it on.
 *
 * Never ship a service-account (Admin SDK) key in the app.
 */
import { getApps } from '@react-native-firebase/app';
import {
  EmailAuthProvider,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  linkWithCredential,
  onAuthStateChanged,
  reauthenticateWithCredential,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from '@react-native-firebase/auth';
import {
  Timestamp,
  clearPersistence,
  collection,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  terminate,
  waitForPendingWrites,
  writeBatch,
  type FieldValue,
  type QueryConstraint,
} from '@react-native-firebase/firestore';
import type { AuthPort, AuthUser, FirestorePort } from '@webdrop/client';
import type { TimestampAdapter } from '@webdrop/shared/firestore';

export const nativeTimestamps: TimestampAdapter<Timestamp, FieldValue> = {
  fromMillis: ms => Timestamp.fromMillis(ms),
  toMillis: value => {
    if (value instanceof Timestamp) return value.toMillis();
    throw new TypeError('not a Firestore Timestamp');
  },
  serverTimestamp: () => serverTimestamp(),
};

export type NativeFirebaseOptions = {
  /**
   * Host of the Auth (9099) and Firestore (8080) emulators. The Android
   * emulator reaches the computer as 10.0.2.2; a phone needs its LAN IP.
   */
  emulatorHost?: string;
};

export type NativeFirebase = { store: FirestorePort; authPort: AuthPort };

const toAuthUser = (u: User | null): AuthUser | null =>
  u
    ? {
        uid: u.uid,
        email: u.email,
        displayName: u.displayName,
        photoURL: u.photoURL,
        isAnonymous: u.isAnonymous,
      }
    : null;

/** Until the native Google/Apple SDKs are wired, keep the build honest. */
const notConfigured = (provider: string) =>
  Promise.reject(new Error(`${provider} sign-in is not configured on native`));

/** Null when google-services.json wasn't bundled (no default Firebase app). */
export function createNativeFirebase({
  emulatorHost,
}: NativeFirebaseOptions = {}): NativeFirebase | null {
  if (getApps().length === 0) return null;

  const auth = getAuth();
  const db = getFirestore();
  if (emulatorHost) {
    connectAuthEmulator(auth, `http://${emulatorHost}:9099`);
    connectFirestoreEmulator(db, emulatorHost, 8080);
  }

  const store: FirestorePort = {
    ts: nativeTimestamps,

    async set(path, data, merge) {
      const ref = doc(db, path);
      await (merge ? setDoc(ref, data, { merge: true }) : setDoc(ref, data));
    },

    async batch(ops) {
      const batch = writeBatch(db);
      for (const op of ops) {
        const ref = doc(db, op.path);
        if (op.type === 'delete') batch.delete(ref);
        else if (op.merge) batch.set(ref, op.data, { merge: true });
        else batch.set(ref, op.data);
      }
      await batch.commit();
    },

    async getFromServer(path) {
      const snap = await getDocFromServer(doc(db, path));
      return snap.exists() ? snap.data() ?? null : null;
    },

    async get(path) {
      const snap = await getDoc(doc(db, path));
      return snap.exists()
        ? {
            id: snap.id,
            data: snap.data() ?? {},
            pending: snap.metadata.hasPendingWrites,
          }
        : null;
    },

    async query(path, q, opts) {
      const constraints: QueryConstraint[] = [];
      if (q.orderBy) {
        constraints.push(orderBy(q.orderBy.field, q.orderBy.direction));
      }
      if (q.startAfter !== undefined)
        constraints.push(startAfter(q.startAfter));
      constraints.push(limit(q.limit));
      const ref = query(collection(db, path), ...constraints);
      const snap = await (opts?.fromServer
        ? getDocsFromServer(ref)
        : getDocs(ref));
      return snap.docs.map(d => ({
        id: d.id,
        data: d.data(),
        pending: d.metadata.hasPendingWrites,
      }));
    },

    watch(path, cb) {
      return onSnapshot(
        doc(db, path),
        { includeMetadataChanges: true },
        {
          next: snap =>
            cb(
              snap.exists()
                ? {
                    id: snap.id,
                    data: snap.data() ?? {},
                    pending: snap.metadata.hasPendingWrites,
                  }
                : null,
            ),
          error: err => console.warn(`[cloud] watch ${path} failed`, err),
        },
      );
    },

    waitForPendingWrites: () => waitForPendingWrites(db),

    // React Native Firebase evicts the terminated instance; clearPersistence
    // then runs on a fresh one, which later calls keep using.
    async clearLocalCache() {
      await terminate(db);
      await clearPersistence(db);
    },
  };

  const signedIn = () => {
    if (!auth.currentUser) {
      throw Object.assign(new Error('not signed in'), {
        code: 'auth/no-current-user',
      });
    }
    return auth.currentUser;
  };

  let restored: Promise<void> | undefined;
  const authPort: AuthPort = {
    ready: () =>
      (restored ??= new Promise(resolve => {
        // The first call can come synchronously, before onAuthStateChanged
        // has returned the unsubscribe function.
        let fired = false;
        let unsubscribe: (() => void) | undefined;
        unsubscribe = onAuthStateChanged(auth, () => {
          fired = true;
          unsubscribe?.();
          resolve();
        });
        if (fired) unsubscribe();
      })),
    currentUser: () => toAuthUser(auth.currentUser),
    async signInAnonymously() {
      return toAuthUser((await signInAnonymously(auth)).user)!;
    },
    async signUp(email, password) {
      const { user } = await createUserWithEmailAndPassword(
        auth,
        email,
        password,
      );
      return toAuthUser(user)!;
    },
    async signIn(email, password) {
      const { user } = await signInWithEmailAndPassword(auth, email, password);
      return toAuthUser(user)!;
    },
    async linkWithEmail(email, password) {
      const { user } = await linkWithCredential(
        signedIn(),
        EmailAuthProvider.credential(email, password),
      );
      return toAuthUser(user)!;
    },
    linkWithGoogle: () => notConfigured('Google'),
    linkWithApple: () => notConfigured('Apple'),
    signInWithGoogle: () => notConfigured('Google'),
    signInWithApple: () => notConfigured('Apple'),
    signOut: () => signOut(auth),
    async reauthenticate(password) {
      const user = signedIn();
      await reauthenticateWithCredential(
        user,
        EmailAuthProvider.credential(user.email ?? '', password),
      );
    },
    deleteCurrentUser: () => deleteUser(signedIn()),
  };

  return { store, authPort };
}
