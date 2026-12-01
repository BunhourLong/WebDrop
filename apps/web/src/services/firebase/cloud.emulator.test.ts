// @vitest-environment node
/**
 * The web cloud layer against the Auth + Firestore emulators (FIRESTORE_SETUP
 * 2.6). Run from the repo root: `npm run firebase:test`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  disableNetwork,
  enableNetwork,
  writeBatch,
  doc,
} from 'firebase/firestore';
import {
  DEVICE_KEY,
  HISTORY_KEY,
  LIST_DATA_TYPE,
  TRUSTED_KEY,
  createCloud,
  type Cloud,
  type FirestorePort,
  type Storage,
} from '@webdrop/client';
import {
  HISTORY_PAGE_SIZE,
  transferDoc,
  transferToFirestore,
  userDoc,
  type HistoryRecord,
} from '@webdrop/shared/firestore';
import { sampleRecord } from '@webdrop/shared/firestore/testData';
import { createWebFirebase, webTimestamps, type WebFirebase } from './client';

const PROJECT = 'demo-webdrop';
const FIRESTORE = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099';
const PASSWORD = 'password123';
const DEVICE_UUID = '0b6f1c4e-3d2a-4f5b-8c7d-1e2f3a4b5c6d';
/** Fixed, like a real install's: createdAt can never change (D4). */
const DEVICE_CREATED_AT = Date.now() - 86_400_000;

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

/** Deletes every document and Auth user in the emulators. */
async function clearEmulators() {
  for (const url of [
    `http://${FIRESTORE}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
    `http://${AUTH}/emulator/v1/projects/${PROJECT}/accounts`,
  ]) {
    const res = await fetch(url, { method: 'DELETE' });
    if (!res.ok) throw new Error(`DELETE ${url}: ${res.status}`);
  }
}

/** Every document path under users/{uid}, read past the rules. */
async function pathsUnder(uid: string): Promise<string[]> {
  const base = `http://${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents`;
  const headers = { Authorization: 'Bearer owner' };
  const res = await fetch(`${base}/users/${uid}:runQuery`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      structuredQuery: { from: [{ allDescendants: true }] },
    }),
  });
  const rows = (await res.json()) as { document?: { name: string } }[];
  const paths = rows.flatMap(r =>
    r.document ? [r.document.name.split('/documents/')[1]] : [],
  );
  const user = await fetch(`${base}/users/${uid}`, { headers });
  return user.ok ? [`users/${uid}`, ...paths] : paths;
}

/** Whether the emulator still has an Auth account for `email`. */
async function authUserExists(email: string) {
  const res = await fetch(
    `http://${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:query`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer owner',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ returnUserInfo: true }),
    },
  );
  const body = (await res.json()) as { userInfo?: { email: string }[] };
  return (body.userInfo ?? []).some(u => u.email === email);
}

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getString: k => map.get(k),
    set: (k, v) => void map.set(k, v),
    delete: k => void map.delete(k),
    clearAll: () => map.clear(),
  };
}

type Setup = {
  fb: WebFirebase;
  cloud: Cloud;
  storage: Storage;
  online: { value: boolean };
  /** Calls that reached the FirestorePort. */
  requests: string[];
};

let apps: WebFirebase[] = [];
let count = 0;

/** A fresh Firebase app + cloud layer, as a new browser tab would have. */
function setup(): Setup {
  const fb = createWebFirebase({
    config: { apiKey: 'demo-api-key', projectId: PROJECT },
    emulatorHost: FIRESTORE.split(':')[0],
    cache: 'memory',
    name: `test-${++count}`,
  });
  apps.push(fb);
  const requests: string[] = [];
  const store = new Proxy(fb.store, {
    get(target, key: keyof FirestorePort) {
      const value = target[key];
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        requests.push(String(key));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  const storage = memoryStorage();
  storage.set(
    DEVICE_KEY,
    JSON.stringify({
      uuid: DEVICE_UUID,
      label: 'Test browser',
      platform: 'linux',
      createdAt: DEVICE_CREATED_AT,
    }),
  );
  const online = { value: true };
  const cloud = createCloud({
    store,
    auth: fb.authPort,
    storage,
    isOnline: () => online.value,
    log: () => {},
  });
  return { fb, cloud, storage, online, requests };
}

let email = '';
/** A signed-up, signed-in user with a unique email. */
async function signedUp(s: Setup) {
  email = `user${count}-${Date.now()}@webdrop.test`;
  return s.cloud.session.signUp(email, PASSWORD);
}

const record = (n: number, files = 1): HistoryRecord => {
  const finishedAt = Date.now() - 1_000_000 + n * 1000;
  return {
    ...sampleRecord(files),
    id: uuid(n),
    startedAt: finishedAt - 500,
    finishedAt,
  };
};

/** Writes `n` transfers as the signed-in user, in one batch. */
async function seedTransfers(s: Setup, uid: string, n: number) {
  const batch = writeBatch(s.fb.db());
  for (let i = 1; i <= n; i++) {
    batch.set(
      doc(s.fb.db(), transferDoc(uid, uuid(i))),
      transferToFirestore(record(i), webTimestamps),
    );
  }
  await batch.commit();
}

beforeEach(clearEmulators);
afterEach(async () => {
  await Promise.all(apps.map(a => a.dispose()));
  apps = [];
});

describe('guest', () => {
  it('U4.2: uploadTransfer returns false and no request reaches the emulator', async () => {
    const s = setup();
    expect(s.cloud.session.isSignedIn()).toBe(false);
    expect(await s.cloud.gateway.uploadTransfer(record(1))).toBe(false);
    expect(s.requests).toEqual([]);
    expect(await pathsUnder('anyone')).toEqual([]);
  });
});

describe('signed in', () => {
  it('links an anonymous guest to a new email account without changing its uid', async () => {
    const s = setup();
    await s.cloud.session.start();
    const before = s.cloud.session.currentSession()!;
    expect(before.isAnonymous).toBe(true);

    email = `linked-${count++}-${Date.now()}@webdrop.test`;
    const after = await s.cloud.session.signIn(email, PASSWORD);

    expect(after.uid).toBe(before.uid);
    expect(after.isAnonymous).toBe(false);
    expect(
      await s.cloud.selector.fetchOne({ listType: LIST_DATA_TYPE.USER }),
    ).toMatchObject({ uid: before.uid, email });
    expect(await pathsUnder(before.uid)).toContain(userDoc(before.uid));
  });

  it('U4.3: a 3-file transfer is one document whose fields match the record', async () => {
    const s = setup();
    const { uid } = await signedUp(s);
    const r = record(1, 3);
    expect(await s.cloud.gateway.uploadTransfer(r)).toBe(true);

    const [read] = await s.cloud.gateway.fetchTransfers();
    expect(read.files).toHaveLength(3);
    const { uploadedAt, synced, ...fields } = read;
    expect(fields).toEqual(r);
    expect(synced).toBe(true);
    expect(uploadedAt).toBeGreaterThan(r.finishedAt);
    expect(await pathsUnder(uid)).toContain(transferDoc(uid, r.id));
  });

  it('U4.5: a wrong password is a clear error and leaves a guest; signOut makes a guest', async () => {
    const s = setup();
    await signedUp(s);
    await s.cloud.session.signOut();
    expect(s.cloud.session.isSignedIn()).toBe(false);

    await expect(
      s.cloud.session.signIn(email, 'wrong-password'),
    ).rejects.toMatchObject({
      code: 'invalid-credentials',
    });
    expect(s.cloud.session.isSignedIn()).toBe(false);

    await s.cloud.session.signIn(email, PASSWORD);
    expect(s.cloud.session.isSignedIn()).toBe(true);
    await s.cloud.session.signOut();
    expect(s.cloud.session.isSignedIn()).toBe(false);
  });

  it('U4.6: onSynced waits for the network, then fires exactly once', async () => {
    const s = setup();
    await signedUp(s);
    await disableNetwork(s.fb.db());

    const h = vi.fn();
    const r = record(1);
    const unsubscribe = s.cloud.gateway.onSynced(r.id, h);
    const upload = s.cloud.gateway.uploadTransfer(r);
    await new Promise(res => setTimeout(res, 500));
    expect(h).not.toHaveBeenCalled();
    const [local] = await s.cloud.gateway.fetchTransfers();
    expect(local).toMatchObject({ id: r.id, synced: false });

    await enableNetwork(s.fb.db());
    expect(await upload).toBe(true);
    await vi.waitFor(() => expect(h).toHaveBeenCalled());
    await new Promise(res => setTimeout(res, 300));
    expect(h).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('D10: uploading the same record twice is true both times and leaves one document', async () => {
    const s = setup();
    const { uid } = await signedUp(s);
    const r = record(1);
    expect(await s.cloud.gateway.uploadTransfer(r)).toBe(true);
    expect(await s.cloud.gateway.uploadTransfer(r)).toBe(true);
    // A changed rewrite is denied by the rules and still counts as synced.
    expect(
      await s.cloud.gateway.uploadTransfer({ ...r, outcome: 'failed' }),
    ).toBe(true);
    const transfers = (await pathsUnder(uid)).filter(p =>
      p.includes('/transfers/'),
    );
    expect(transfers).toEqual([transferDoc(uid, r.id)]);
    expect((await s.cloud.gateway.fetchTransfers())[0].outcome).toBe(
      'completed',
    );
  });

  it('D5: signing in uploads the 3 local guest pairs, never guest history', async () => {
    const owner = setup();
    await signedUp(owner);
    await owner.cloud.session.signOut();

    const s = setup();
    const pair = {
      label: 'Peer',
      platform: 'android',
      pairedAt: Date.now() - 5000,
      lastUsedAt: Date.now(),
    };
    s.storage.set(
      TRUSTED_KEY,
      JSON.stringify({ [uuid(1)]: pair, [uuid(2)]: pair, [uuid(3)]: pair }),
    );
    s.storage.set(
      HISTORY_KEY,
      JSON.stringify([
        {
          kind: 'pairing',
          at: Date.now(),
          deviceUuid: uuid(1),
          label: 'Peer',
          platform: 'android',
          role: 'sender',
          outcome: 'paired',
        },
      ]),
    );
    const { uid } = await s.cloud.session.signIn(email, PASSWORD);

    const paths = await pathsUnder(uid);
    expect(paths.filter(p => p.includes('/pairings/')).sort()).toEqual(
      [1, 2, 3].map(
        n => `users/${uid}/devices/${DEVICE_UUID}/pairings/${uuid(n)}`,
      ),
    );
    expect(paths).toContain(`users/${uid}/devices/${DEVICE_UUID}`);
    expect(paths.filter(p => p.includes('/transfers/'))).toEqual([]);
  });

  it(`paging: 120 transfers come back as ${HISTORY_PAGE_SIZE}/${HISTORY_PAGE_SIZE}/20, newest first, no duplicates`, async () => {
    const s = setup();
    const { uid } = await signedUp(s);
    await seedTransfers(s, uid, 120);

    const sizes: number[] = [];
    const all: HistoryRecord[] = [];
    let after: number | undefined;
    for (;;) {
      const page = await s.cloud.gateway.fetchTransfers({
        startAfterFinishedAt: after,
      });
      if (!page.length) break;
      sizes.push(page.length);
      all.push(...page);
      after = page[page.length - 1].finishedAt;
    }
    expect(sizes).toEqual([50, 50, 20]);
    expect(new Set(all.map(r => r.id)).size).toBe(120);
    expect(all[0].id).toBe(uuid(120));
    expect(
      all.every((r, i) => i === 0 || all[i - 1].finishedAt > r.finishedAt),
    ).toBe(true);
  });

  it('data selector: pages on a Timestamp cursor and reads one record', async () => {
    const s = setup();
    const { uid } = await signedUp(s);
    await seedTransfers(s, uid, 120);
    const q = { listType: LIST_DATA_TYPE.TRANSFERS } as const;

    const pages = [await s.cloud.selector.fetchList(q)];
    while (pages[pages.length - 1].next !== null)
      pages.push(
        await s.cloud.selector.fetchList(q, pages[pages.length - 1].next),
      );

    expect(pages.map(p => p.results.length)).toEqual([50, 50, 20]);
    const ids = pages.flatMap(p => p.results.map(r => r.id));
    expect(new Set(ids).size).toBe(120);
    expect(ids[0]).toBe(uuid(120));

    const user = await s.cloud.selector.fetchOne({
      listType: LIST_DATA_TYPE.USER,
    });
    expect(user).toMatchObject({ uid, email });
    const device = await s.cloud.selector.fetchOne({
      listType: LIST_DATA_TYPE.DEVICES,
    });
    expect(device).toMatchObject({ deviceUuid: DEVICE_UUID });
  });
});

describe('deleteAccount', () => {
  async function seededAccount(s: Setup, transfers = 20) {
    const { uid } = await signedUp(s);
    await seedTransfers(s, uid, transfers);
    await s.cloud.gateway.upsertPair(
      {
        peerUuid: uuid(900),
        peerLabel: 'Peer',
        peerPlatform: 'windows',
        pairedAt: Date.now() - 1000,
        lastUsedAt: Date.now(),
      },
      DEVICE_UUID,
    );
    expect((await pathsUnder(uid)).length).toBe(1 + 1 + 1 + transfers);
    return uid;
  }

  it('DEL-1: leaves nothing under users/{uid} and removes the Auth user', async () => {
    const s = setup();
    const uid = await seededAccount(s);
    const result = await s.cloud.session.deleteAccount(PASSWORD);
    expect(await pathsUnder(uid)).toEqual([]);
    expect(await authUserExists(email)).toBe(false);
    expect(s.cloud.session.isSignedIn()).toBe(false);
    // Guest data is only cleared if the user says so.
    expect(s.storage.getString(DEVICE_KEY)).toBeDefined();
    expect(typeof result.clearGuestData).toBe('function');
  });

  it('DEL-2: interrupted after the first batch, a second run finishes cleanly', async () => {
    const s = setup();
    const uid = await seededAccount(s, 150);
    const batch = s.fb.store.batch;
    let batches = 0;
    s.fb.store.batch = async ops => {
      if (++batches === 2) throw new Error('connection lost');
      return batch(ops);
    };
    await expect(s.cloud.session.deleteAccount(PASSWORD)).rejects.toThrow(
      'connection lost',
    );
    expect((await pathsUnder(uid)).length).toBe(1 + 1 + 1 + 50);
    expect(await authUserExists(email)).toBe(true);

    s.fb.store.batch = batch;
    await s.cloud.session.deleteAccount(PASSWORD);
    expect(await pathsUnder(uid)).toEqual([]);
    expect(await authUserExists(email)).toBe(false);
  });

  it('DEL-3: offline, it refuses before deleting anything', async () => {
    const s = setup();
    const uid = await seededAccount(s);
    const before = await pathsUnder(uid);
    s.online.value = false;
    await expect(s.cloud.session.deleteAccount(PASSWORD)).rejects.toMatchObject(
      { code: 'offline' },
    );
    expect(await pathsUnder(uid)).toEqual(before);
    expect(await authUserExists(email)).toBe(true);
    expect(s.cloud.session.isSignedIn()).toBe(true);
  });
});
