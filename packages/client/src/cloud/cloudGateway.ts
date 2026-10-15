/**
 * CloudGateway (Report Table 19, as changed by FIRESTORE_SETUP 2.1): the only
 * code that reads or writes the signed-in user's Firestore data. Guests get
 * `false` / `[]` / a no-op and no request is made (U4.2).
 *
 * Every write goes through the shared mappers, which validate with the
 * shared zod schemas first: an invalid record throws a ZodError before
 * anything is sent. Runtime failures (offline, denied) resolve `false` and
 * are logged.
 */
import {
  HISTORY_PAGE_SIZE,
  QUERY_LIMIT_MAX,
  devicesCol,
  deviceDoc,
  deviceToFirestore,
  pairDoc,
  pairFromFirestore,
  pairToFirestore,
  pairingDoc,
  pairingFromFirestore,
  pairingToFirestore,
  pairingsCol,
  pairsCol,
  transferDoc,
  transferFromFirestore,
  transferToFirestore,
  transfersCol,
  userDoc,
  userToFirestore,
  type DeviceIdentity,
  type HistoryRecord,
  type PairingRecord,
  type TrustedPair,
} from '@webdrop/shared/firestore';
import {
  isPermissionDenied,
  type AuthUser,
  type DocSnapshot,
  type FirestorePort,
  type WriteOp,
} from './ports';

/** Firestore's limit on writes in one batch. */
export const BATCH_LIMIT = 500;

export type FetchTransfersOptions = {
  /** Page size: default HISTORY_PAGE_SIZE, at most QUERY_LIMIT_MAX. */
  limit?: number;
  /** The `finishedAt` of the last record of the previous page. */
  startAfterFinishedAt?: number;
};

export interface CloudGateway {
  /**
   * Creates `users/{uid}` if it doesn't exist yet, so an account whose
   * sign-up write failed gets it on the next sign-in. Not in Table 19.
   */
  ensureUserAccount(): Promise<boolean>;
  /** D4: one idempotent merge write; `createdAt` is always the local one. */
  upsertDevice(identity: DeviceIdentity): Promise<boolean>;
  /** D9 / D10: write-once, `uploadedAt` set by the server. */
  uploadTransfer(record: HistoryRecord): Promise<boolean>;
  /** Newest first by `finishedAt`, one page. `synced` from pending writes. */
  fetchTransfers(opts?: FetchTransfersOptions): Promise<HistoryRecord[]>;
  upsertPair(pair: TrustedPair, deviceUuid: string): Promise<boolean>;
  /** D5: every pair in batches of at most BATCH_LIMIT. */
  upsertPairs(pairs: TrustedPair[], deviceUuid: string): Promise<boolean>;
  /** A finished PIN pairing (write-once). */
  uploadPairing(record: PairingRecord): Promise<boolean>;
  /** One device's trusted pairs, at most QUERY_LIMIT_MAX. */
  fetchPairs(deviceUuid: string): Promise<TrustedPair[]>;
  /** The newest QUERY_LIMIT_MAX pairings, every device. */
  fetchPairings(): Promise<PairingRecord[]>;
  /** UC-9 forget. */
  deletePair(peerUuid: string, deviceUuid: string): Promise<boolean>;
  /** Calls `h` once, when the record's write reaches the server (U4.6). */
  onSynced(recordId: string, h: () => void): () => void;
  /**
   * Deletes everything under `users/{uid}`, deepest first, in pages of
   * QUERY_LIMIT_MAX, awaiting each batch's server commit. Safe to run again
   * after an interruption. Only for SessionManager.deleteAccount.
   */
  deleteAllUserData(): Promise<void>;
}

export type CloudGatewayOptions = {
  store: FirestorePort;
  /** The signed-in user, or null for a guest. Read on every call. */
  user: () => AuthUser | null;
  /**
   * This install's device UUID. Its trusted pairs are deleted even if its
   * device document is missing (a parent-less subcollection can't be listed).
   */
  localDeviceUuid?: () => string | undefined;
  log?: (message: string, err?: unknown) => void;
  now?: () => number;
};

const clampLimit = (n: number) =>
  Math.min(Math.max(Math.trunc(n), 1), QUERY_LIMIT_MAX);

export function createCloudGateway({
  store,
  user,
  localDeviceUuid = () => undefined,
  log = (message, err) => console.warn(`[cloud] ${message}`, err ?? ''),
  now = Date.now,
}: CloudGatewayOptions): CloudGateway {
  const { ts } = store;

  /** Runs `write` for the signed-in user; false for guests or on failure. */
  async function write(
    what: string,
    write: (uid: string) => Promise<unknown>,
  ): Promise<boolean> {
    const u = user();
    if (!u) return false;
    try {
      await write(u.uid);
      return true;
    } catch (err) {
      log(`${what} failed`, err);
      return false;
    }
  }

  async function batches(ops: WriteOp[]) {
    for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
      await store.batch(ops.slice(i, i + BATCH_LIMIT));
    }
  }

  /** Maps each doc, skipping (and logging) the ones that don't parse. */
  function readable<T>(
    page: DocSnapshot[],
    what: string,
    read: (d: DocSnapshot) => T,
  ): T[] {
    return page.flatMap(d => {
      try {
        return [read(d)];
      } catch (err) {
        log(`skipping unreadable ${what} ${d.id}`, err);
        return [];
      }
    });
  }

  /** Deletes every document of `col`, a page at a time; `before` runs per doc first. */
  async function deleteAll(
    col: string,
    before?: (id: string) => Promise<void>,
  ) {
    for (;;) {
      const page = await store.query(
        col,
        { limit: QUERY_LIMIT_MAX },
        { fromServer: true },
      );
      if (page.length === 0) return;
      if (before) for (const d of page) await before(d.id);
      await store.batch(
        page.map(d => ({ type: 'delete' as const, path: `${col}/${d.id}` })),
      );
    }
  }

  return {
    async ensureUserAccount() {
      const u = user();
      if (!u) return false;
      return write('ensureUserAccount', async uid => {
        if (await store.getFromServer(userDoc(uid))) return;
        const account = {
          uid,
          email: u.email,
          displayName: null,
          createdAt: now(),
        };
        await store.set(userDoc(uid), userToFirestore(account, ts));
      });
    },

    async upsertDevice(identity) {
      const data = deviceToFirestore(identity, ts);
      return write('upsertDevice', uid =>
        store.set(deviceDoc(uid, identity.deviceUuid), data, true),
      );
    },

    async uploadTransfer(record) {
      const u = user();
      if (!u) return false;
      const data = transferToFirestore(record, ts, now());
      const path = transferDoc(u.uid, record.id);
      try {
        await store.set(path, data);
        return true;
      } catch (err) {
        // D10: a denied rewrite of a record the server already has means
        // it's synced (the rules only let a re-upload move uploadedAt).
        if (isPermissionDenied(err)) {
          const existing = await store.getFromServer(path).catch(() => null);
          if (existing) {
            log(`transfer ${record.id} already synced`);
            return true;
          }
        }
        log(`uploadTransfer ${record.id} failed`, err);
        return false;
      }
    },

    async fetchTransfers({ limit, startAfterFinishedAt } = {}) {
      const u = user();
      if (!u) return [];
      const page = await store.query(transfersCol(u.uid), {
        orderBy: { field: 'finishedAt', direction: 'desc' },
        startAfter:
          startAfterFinishedAt === undefined
            ? undefined
            : ts.fromMillis(startAfterFinishedAt),
        limit: clampLimit(limit ?? HISTORY_PAGE_SIZE),
      });
      return page.flatMap(d => {
        try {
          return [
            { ...transferFromFirestore(d.id, d.data, ts), synced: !d.pending },
          ];
        } catch (err) {
          log(`skipping unreadable transfer ${d.id}`, err);
          return [];
        }
      });
    },

    async upsertPair(pair, deviceUuid) {
      const data = pairToFirestore(pair, ts);
      return write('upsertPair', uid =>
        store.set(pairDoc(uid, deviceUuid, pair.peerUuid), data, true),
      );
    },

    async upsertPairs(pairs, deviceUuid) {
      const docs = pairs.map(
        p => [p.peerUuid, pairToFirestore(p, ts)] as const,
      );
      return write('upsertPairs', uid =>
        batches(
          docs.map(([peerUuid, data]) => ({
            type: 'set',
            path: pairDoc(uid, deviceUuid, peerUuid),
            data,
            merge: true,
          })),
        ),
      );
    },

    async uploadPairing(record) {
      const data = pairingToFirestore(record, ts);
      return write('uploadPairing', uid =>
        store.set(pairingDoc(uid, record.id), data),
      );
    },

    async fetchPairs(deviceUuid) {
      const u = user();
      if (!u) return [];
      const page = await store.query(pairsCol(u.uid, deviceUuid), {
        limit: QUERY_LIMIT_MAX,
      });
      return readable(page, 'pair', d => pairFromFirestore(d.id, d.data, ts));
    },

    async fetchPairings() {
      const u = user();
      if (!u) return [];
      const page = await store.query(pairingsCol(u.uid), {
        orderBy: { field: 'at', direction: 'desc' },
        limit: QUERY_LIMIT_MAX,
      });
      return readable(page, 'pairing', d =>
        pairingFromFirestore(d.id, d.data, ts),
      );
    },

    async deletePair(peerUuid, deviceUuid) {
      return write('deletePair', uid =>
        store.batch([
          { type: 'delete', path: pairDoc(uid, deviceUuid, peerUuid) },
        ]),
      );
    },

    onSynced(recordId, h) {
      const u = user();
      if (!u) return () => {};
      let done = false;
      let unsubscribe: (() => void) | undefined;
      unsubscribe = store.watch(transferDoc(u.uid, recordId), snap => {
        if (done || !snap || snap.pending) return;
        done = true;
        h();
        // The first snapshot can arrive before watch() returns.
        if (unsubscribe) unsubscribe();
        else Promise.resolve().then(() => unsubscribe?.());
      });
      return () => {
        done = true;
        unsubscribe?.();
      };
    },

    async deleteAllUserData() {
      const u = user();
      if (!u) throw new Error('deleteAllUserData: not signed in');
      const { uid } = u;
      await deleteAll(transfersCol(uid));
      await deleteAll(pairingsCol(uid));
      const local = localDeviceUuid();
      if (local) await deleteAll(pairsCol(uid, local));
      await deleteAll(devicesCol(uid), id => deleteAll(pairsCol(uid, id)));
      await store.batch([{ type: 'delete', path: userDoc(uid) }]);
    },
  };
}
