/**
 * Firebase for the browser: the modular `firebase` SDK behind the
 * FirestorePort and AuthPort contracts of packages/client.
 *
 * The web config is public by design; Security Rules guard the data. Never
 * put a service-account (Admin SDK) key in the web app.
 */
import {
  deleteApp,
  initializeApp,
  type FirebaseApp,
  type FirebaseOptions,
} from 'firebase/app';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  linkWithCredential,
  linkWithPopup,
  reauthenticateWithCredential,
  signInAnonymously,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
  type UserCredential,
} from 'firebase/auth';
import {
  Timestamp,
  clearIndexedDbPersistence,
  collection,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  initializeFirestore,
  limit,
  memoryLocalCache,
  onSnapshot,
  orderBy,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  terminate,
  waitForPendingWrites,
  writeBatch,
  type FieldValue,
  type Firestore,
  type FirestoreSettings,
  type QueryConstraint,
} from 'firebase/firestore';
import type { AuthPort, AuthUser, FirestorePort } from '@webdrop/client';
import type { TimestampAdapter } from '@webdrop/shared/firestore';

export const webTimestamps: TimestampAdapter<Timestamp, FieldValue> = {
  fromMillis: ms => Timestamp.fromMillis(ms),
  toMillis: value => {
    if (value instanceof Timestamp) return value.toMillis();
    throw new TypeError('not a Firestore Timestamp');
  },
  serverTimestamp: () => serverTimestamp(),
};

export type WebFirebaseOptions = {
  config: FirebaseOptions;
  /** Host of the Auth (9099) and Firestore (8080) emulators, e.g. 127.0.0.1. */
  emulatorHost?: string;
  /** `persistent` (IndexedDB, the app) or `memory` (tests, no IndexedDB). */
  cache?: 'persistent' | 'memory';
  /** Firebase app name; tests use one per case. */
  name?: string;
};

export type WebFirebase = {
  app: FirebaseApp;
  auth: Auth;
  /** The current Firestore instance; replaced after clearLocalCache(). */
  db(): Firestore;
  store: FirestorePort;
  authPort: AuthPort;
  dispose(): Promise<void>;
};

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

const fromCredential = ({ user }: UserCredential) => toAuthUser(user)!;

const appleProvider = () => new OAuthProvider('apple.com');

export function createWebFirebase({
  config,
  emulatorHost,
  cache = 'persistent',
  name,
}: WebFirebaseOptions): WebFirebase {
  const app = initializeApp(config, name);
  const auth = getAuth(app);
  if (emulatorHost) {
    connectAuthEmulator(auth, `http://${emulatorHost}:9099`, {
      disableWarnings: true,
    });
  }

  const settings: FirestoreSettings = {
    localCache:
      cache === 'persistent'
        ? persistentLocalCache({ tabManager: persistentMultipleTabManager() })
        : memoryLocalCache(),
  };
  const open = () => {
    const db = initializeFirestore(app, settings);
    if (emulatorHost) connectFirestoreEmulator(db, emulatorHost, 8080);
    return db;
  };
  let db = open();

  const store: FirestorePort = {
    ts: webTimestamps,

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
      return snap.exists() ? snap.data() : null;
    },

    async get(path) {
      const snap = await getDoc(doc(db, path));
      return snap.exists()
        ? {
            id: snap.id,
            data: snap.data(),
            pending: snap.metadata.hasPendingWrites,
          }
        : null;
    },

    async query(path, q, opts) {
      const constraints: QueryConstraint[] = [];
      if (q.orderBy)
        constraints.push(orderBy(q.orderBy.field, q.orderBy.direction));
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
        snap =>
          cb(
            snap.exists()
              ? {
                  id: snap.id,
                  data: snap.data(),
                  pending: snap.metadata.hasPendingWrites,
                }
              : null,
          ),
        err => console.warn(`[cloud] watch ${path} failed`, err),
      );
    },

    waitForPendingWrites: () => waitForPendingWrites(db),

    async clearLocalCache() {
      await terminate(db);
      if (cache === 'persistent') await clearIndexedDbPersistence(db);
      db = open();
    },
  };

  const signedIn = () => {
    if (!auth.currentUser)
      throw Object.assign(new Error('not signed in'), {
        code: 'auth/no-current-user',
      });
    return auth.currentUser;
  };

  const authPort: AuthPort = {
    ready: () => auth.authStateReady(),
    currentUser: () => toAuthUser(auth.currentUser),
    async signInAnonymously() {
      return toAuthUser((await signInAnonymously(auth)).user)!;
    },
    async signUp(email, password) {
      return toAuthUser(
        (await createUserWithEmailAndPassword(auth, email, password)).user,
      )!;
    },
    async signIn(email, password) {
      return toAuthUser(
        (await signInWithEmailAndPassword(auth, email, password)).user,
      )!;
    },
    async linkWithEmail(email, password) {
      const credential = EmailAuthProvider.credential(email, password);
      return fromCredential(
        await linkWithCredential(signedIn(), credential),
      );
    },
    linkWithGoogle: () =>
      linkWithPopup(signedIn(), new GoogleAuthProvider()).then(fromCredential),
    linkWithApple: () =>
      linkWithPopup(signedIn(), appleProvider()).then(fromCredential),
    signInWithGoogle: () =>
      signInWithPopup(auth, new GoogleAuthProvider()).then(fromCredential),
    signInWithApple: () =>
      signInWithPopup(auth, appleProvider()).then(fromCredential),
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

  return {
    app,
    auth,
    db: () => db,
    store,
    authPort,
    async dispose() {
      await terminate(db);
      await deleteApp(app);
    },
  };
}
