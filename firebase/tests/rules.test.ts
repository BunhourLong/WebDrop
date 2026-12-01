/**
 * Security Rules tests R1–R9 (FIRESTORE_SETUP 1.5; R5 = devices/{d}/pairings, Oct 16). Run with
 * `npm run firebase:test`, which starts the emulators around them.
 */
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  type DocumentData,
  type Firestore,
} from 'firebase/firestore';
import {
  MAX_FILES_PER_OFFER,
  deviceDoc,
  deviceToFirestore,
  devicesCol,
  pairDoc,
  pairToFirestore,
  pairsCol,
  transferDoc,
  transferToFirestore,
  transfersCol,
  userDoc,
  userToFirestore,
  type HistoryRecord,
} from '@webdrop/shared/firestore';
import {
  DEVICE_UUID,
  PEER_UUID,
  TRANSFER_ID,
  sampleDevice,
  sampleFile,
  samplePair,
  sampleRecord,
} from '@webdrop/shared/firestore/testData';
import { asAdmin, dbAs, rulesEnv, webTs } from './helpers';

const MINUTE = 60_000;
const now = Date.now();
const OTHER_UUID = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

const userData = (uid = 'alice') =>
  userToFirestore(
    { uid, email: `${uid}@webdrop.test`, displayName: 'Alice', createdAt: now },
    webTs,
  );
const deviceData = () =>
  deviceToFirestore(
    { ...sampleDevice(), createdAt: now - 1440 * MINUTE, lastSeenAt: now },
    webTs,
  );
const pairData = () =>
  pairToFirestore(
    { ...samplePair(), pairedAt: now - 60 * MINUTE, lastUsedAt: now },
    webTs,
  );
const record = (files = 1): HistoryRecord => ({
  ...sampleRecord(files),
  startedAt: now - MINUTE,
  finishedAt: now,
});
const transferData = (files = 1): DocumentData =>
  transferToFirestore(record(files), webTs);

let env: RulesTestEnvironment;
let alice: Firestore;

before(async () => {
  env = await rulesEnv();
});
afterEach(async () => {
  await env.clearFirestore();
});
after(async () => {
  await env.cleanup();
});

/** Every document of `uid`'s tree, written with the rules off. */
async function seedTree(uid: string) {
  await asAdmin(env, async db => {
    await setDoc(doc(db, userDoc(uid)), userData(uid));
    await setDoc(doc(db, deviceDoc(uid, DEVICE_UUID)), deviceData());
    await setDoc(doc(db, pairDoc(uid, DEVICE_UUID, PEER_UUID)), pairData());
    await setDoc(doc(db, transferDoc(uid, TRANSFER_ID)), transferData());
  });
}

const docPaths = (uid: string) => ({
  user: userDoc(uid),
  device: deviceDoc(uid, DEVICE_UUID),
  pair: pairDoc(uid, DEVICE_UUID, PEER_UUID),
  transfer: transferDoc(uid, TRANSFER_ID),
});
const colPaths = (uid: string) => [
  devicesCol(uid),
  pairsCol(uid, DEVICE_UUID),
  transfersCol(uid),
];
const validData = (): Record<
  keyof ReturnType<typeof docPaths>,
  DocumentData
> => ({
  user: userData(),
  device: deviceData(),
  pair: pairData(),
  transfer: transferData(),
});

describe('R1 unauthenticated', () => {
  it('denies every read and write on every collection', async () => {
    await seedTree('alice');
    const anon = dbAs(env);
    const data = validData();
    for (const [kind, path] of Object.entries(docPaths('alice'))) {
      await assertFails(getDoc(doc(anon, path)));
      await assertFails(
        setDoc(doc(anon, path), data[kind as keyof typeof data]),
      );
      await assertFails(updateDoc(doc(anon, path), { x: 1 }));
      await assertFails(deleteDoc(doc(anon, path)));
    }
    for (const path of colPaths('alice')) {
      await assertFails(getDocs(query(collection(anon, path), limit(10))));
    }
    await assertFails(getDocs(query(collection(anon, 'users'), limit(10))));
  });
});

describe('R2 cross-user', () => {
  it("denies user A every operation on user B's documents", async () => {
    await seedTree('bob');
    alice = dbAs(env, 'alice');
    const data = validData();
    for (const [kind, path] of Object.entries(docPaths('bob'))) {
      await assertFails(getDoc(doc(alice, path)));
      await assertFails(
        setDoc(doc(alice, path), data[kind as keyof typeof data]),
      );
      await assertFails(updateDoc(doc(alice, path), { x: 1 }));
      await assertFails(deleteDoc(doc(alice, path)));
    }
    for (const path of colPaths('bob')) {
      await assertFails(getDocs(query(collection(alice, path), limit(10))));
    }
    // Creating a new document in B's tree, not only touching existing ones.
    await assertFails(
      setDoc(doc(alice, deviceDoc('bob', OTHER_UUID)), deviceData()),
    );
  });
});

describe('R3 users', () => {
  before(() => {
    alice = dbAs(env, 'alice');
  });
  const ref = () => doc(alice, userDoc('alice'));

  it('allows a valid create', async () => {
    await assertSucceeds(setDoc(ref(), userData()));
  });

  it('allows a null display name', async () => {
    await assertSucceeds(setDoc(ref(), { ...userData(), displayName: null }));
  });

  it('allows an anonymous user (no email in the token) a null email', async () => {
    const anon = env
      .authenticatedContext('anon')
      .firestore() as unknown as Firestore;
    await assertSucceeds(
      setDoc(doc(anon, userDoc('anon')), { ...userData('anon'), email: null }),
    );
    await assertFails(setDoc(doc(anon, userDoc('anon')), userData('anon')));
  });

  it('denies a null email to a user with an email', async () => {
    await assertFails(setDoc(ref(), { ...userData(), email: null }));
  });

  it('denies an email other than the token email', async () => {
    await assertFails(
      setDoc(ref(), { ...userData(), email: 'mallory@webdrop.test' }),
    );
  });

  it('denies an extra field', async () => {
    await assertFails(setDoc(ref(), { ...userData(), admin: true }));
  });

  it('denies an untrimmed display name', async () => {
    await assertFails(setDoc(ref(), { ...userData(), displayName: ' Alice' }));
  });

  it('allows updating displayName only', async () => {
    await setDoc(ref(), userData());
    await assertSucceeds(updateDoc(ref(), { displayName: 'Ally' }));
    await assertSucceeds(updateDoc(ref(), { displayName: null }));
  });

  it('denies updating createdAt or email', async () => {
    await setDoc(ref(), userData());
    await assertFails(updateDoc(ref(), { createdAt: Timestamp.fromMillis(0) }));
    await assertFails(updateDoc(ref(), { email: 'other@webdrop.test' }));
  });

  it('allows a guest to fill in its email once when it is linked', async () => {
    const guest = env
      .authenticatedContext('anon')
      .firestore() as unknown as Firestore;
    const linked = env
      .authenticatedContext('anon', { email: 'anon@webdrop.test' })
      .firestore() as unknown as Firestore;

    await assertSucceeds(
      setDoc(doc(guest, userDoc('anon')), {
        ...userData('anon'),
        email: null,
      }),
    );
    await assertSucceeds(
      updateDoc(doc(linked, userDoc('anon')), {
        email: 'anon@webdrop.test',
      }),
    );
    await assertSucceeds(
      updateDoc(doc(linked, userDoc('anon')), { displayName: 'Linked' }),
    );
  });

  it('denies changing the email again after linking', async () => {
    const linked = env
      .authenticatedContext('anon', { email: 'anon@webdrop.test' })
      .firestore() as unknown as Firestore;
    await assertSucceeds(
      setDoc(doc(linked, userDoc('anon')), userData('anon')),
    );
    await assertFails(
      updateDoc(doc(linked, userDoc('anon')), {
        email: 'other@webdrop.test',
      }),
    );
    await assertFails(
      updateDoc(doc(linked, userDoc('anon')), { email: null }),
    );
  });

  it('denies listing users', async () => {
    await assertFails(getDocs(query(collection(alice, 'users'), limit(1))));
  });
});

describe('R4 devices', () => {
  before(() => {
    alice = dbAs(env, 'alice');
  });
  const ref = (id = DEVICE_UUID) => doc(alice, deviceDoc('alice', id));

  it('allows a valid create', async () => {
    await assertSucceeds(setDoc(ref(), deviceData()));
  });

  it('denies a doc id that is not a lowercase v4 UUID', async () => {
    await assertFails(setDoc(ref('not-a-uuid'), deviceData()));
    await assertFails(setDoc(ref(DEVICE_UUID.toUpperCase()), deviceData()));
    await assertFails(
      setDoc(ref('0b6f1c4e-3d2a-1f5b-8c7d-1e2f3a4b5c6d'), deviceData()),
    );
  });

  it('denies a bad platform', async () => {
    await assertFails(setDoc(ref(), { ...deviceData(), platform: 'beos' }));
  });

  it('denies labels of length 0 and 41 and with surrounding spaces', async () => {
    await assertFails(setDoc(ref(), { ...deviceData(), label: '' }));
    await assertFails(
      setDoc(ref(), { ...deviceData(), label: 'x'.repeat(41) }),
    );
    await assertFails(setDoc(ref(), { ...deviceData(), label: ' Pixel 7 ' }));
    await assertSucceeds(
      setDoc(ref(), { ...deviceData(), label: 'x'.repeat(40) }),
    );
  });

  it('allows a merge update that keeps createdAt (D4)', async () => {
    await setDoc(ref(), deviceData());
    await assertSucceeds(
      setDoc(
        ref(),
        { ...deviceData(), label: 'Renamed', lastSeenAt: Timestamp.now() },
        { merge: true },
      ),
    );
  });

  it('stores its own uuid: missing or different from the doc id is denied', async () => {
    const { deviceUuid: _, ...withoutUuid } = deviceData();
    await assertFails(setDoc(ref(), withoutUuid));
    await assertFails(setDoc(ref(), { ...deviceData(), deviceUuid: PEER_UUID }));
  });

  it('denies changing createdAt', async () => {
    await setDoc(ref(), deviceData());
    await assertFails(
      setDoc(
        ref(),
        { ...deviceData(), createdAt: Timestamp.fromMillis(now) },
        { merge: true },
      ),
    );
  });
});

describe('R5 pairings (paired devices)', () => {
  before(() => {
    alice = dbAs(env, 'alice');
  });
  const ref = (id = PEER_UUID) => doc(alice, pairDoc('alice', DEVICE_UUID, id));

  it('allows a valid create', async () => {
    await assertSucceeds(setDoc(ref(), pairData()));
  });

  it('denies a non-UUID peer id', async () => {
    await assertFails(setDoc(ref('peer'), pairData()));
  });

  it('stores the peer uuid: missing or different from the doc id is denied', async () => {
    const { peerUuid: _, ...withoutUuid } = pairData();
    await assertFails(setDoc(ref(), withoutUuid));
    await assertFails(setDoc(ref(DEVICE_UUID), pairData())); // id != peerUuid
  });

  it('the old trustedPairs path is gone', async () => {
    const old = `${deviceDoc('alice', DEVICE_UUID)}/trustedPairs/${PEER_UUID}`;
    await assertFails(setDoc(doc(alice, old), pairData()));
  });

  it('allows a lastUsedAt update and denies a pairedAt change', async () => {
    await setDoc(ref(), pairData());
    await assertSucceeds(updateDoc(ref(), { lastUsedAt: Timestamp.now() }));
    await assertFails(updateDoc(ref(), { pairedAt: Timestamp.now() }));
  });

  it('allows delete', async () => {
    await setDoc(ref(), pairData());
    await assertSucceeds(deleteDoc(ref()));
  });
});

describe('R6 transfers create', () => {
  before(() => {
    alice = dbAs(env, 'alice');
  });
  const ref = (id = TRANSFER_ID) => doc(alice, transferDoc('alice', id));

  it('allows 1 file', async () => {
    await assertSucceeds(setDoc(ref(), transferData(1)));
  });

  it(`allows ${MAX_FILES_PER_OFFER} files (expression budget)`, async () => {
    await assertSucceeds(setDoc(ref(), transferData(MAX_FILES_PER_OFFER)));
  });

  it(`denies 0 and ${MAX_FILES_PER_OFFER + 1} files`, async () => {
    await assertFails(
      setDoc(ref(), { ...transferData(), files: [], fileCount: 0 }),
    );
    const files = Array.from({ length: MAX_FILES_PER_OFFER + 1 }, (_, i) =>
      sampleFile(i),
    );
    await assertFails(
      setDoc(ref(), {
        ...transferData(),
        files,
        fileCount: MAX_FILES_PER_OFFER + 1,
      }),
    );
  });

  it('denies a non-UUID transfer id', async () => {
    await assertFails(setDoc(ref('transfer-1'), transferData()));
  });

  const invalid: [string, DocumentData][] = [
    ['fileCount mismatch', { fileCount: 2 }],
    ['bad outcome', { outcome: 'paused' }],
    ['bad direction', { direction: 'both' }],
    ['negative totalBytes', { totalBytes: -1 }],
    ['non-integer totalBytes', { totalBytes: 1.5 }],
    ['bad peerUuid', { peerUuid: 'peer' }],
    ['untrimmed peerLabel', { peerLabel: ' PC' }],
    [
      'finishedAt before startedAt',
      { startedAt: Timestamp.fromMillis(now + 1000) },
    ],
    [
      'finishedAt 10 minutes in the future',
      { finishedAt: Timestamp.fromMillis(Date.now() + 10 * MINUTE) },
    ],
    ['uploadedAt not the server time', { uploadedAt: Timestamp.now() }],
    ['files not a list', { files: { 0: sampleFile(0) } }],
    ['extra top-level field', { note: 'hi' }],
  ];
  for (const [name, patch] of invalid) {
    it(`denies ${name}`, async () => {
      await assertFails(setDoc(ref(), { ...transferData(), ...patch }));
    });
  }

  // D7 (decided 2026-10-13): the rules check `files` as a whole, not each
  // file map, because no per-file check fits 100 files in the expression
  // budget. These raw documents pass the rules; the shared mapper never
  // produces them: it rejects (throws) or normalises (lowercase hash, only
  // the four stored keys).
  type File = HistoryRecord['files'][number];
  const mapFile = (file: DocumentData) =>
    transferToFirestore({ ...record(1), files: [file as File] }, webTs)
      .files[0];
  const badFiles: [string, DocumentData, (file: DocumentData) => void][] = [
    [
      'a 10-char sha256 (U4.4)',
      { ...sampleFile(0), sha256: 'abcdef0123' },
      f => assert.throws(() => mapFile(f)),
    ],
    [
      'a non-integer sizeBytes',
      { ...sampleFile(0), sizeBytes: 1.5 },
      f => assert.throws(() => mapFile(f)),
    ],
    [
      'an uppercase sha256',
      { ...sampleFile(0), sha256: 'A'.repeat(64) },
      f => assert.equal(mapFile(f).sha256, 'a'.repeat(64)),
    ],
    [
      'an extra key in a file map',
      { ...sampleFile(0), path: '/tmp' },
      f =>
        assert.deepEqual(Object.keys(mapFile(f)).sort(), [
          'mimeType',
          'name',
          'sha256',
          'sizeBytes',
        ]),
    ],
  ];
  for (const [name, file, clientCheck] of badFiles) {
    it(`leaves ${name} to the client mapper (D7)`, async () => {
      clientCheck(file);
      await assertSucceeds(setDoc(ref(), { ...transferData(), files: [file] }));
    });
  }
});

describe('R7 re-upload', () => {
  before(() => {
    alice = dbAs(env, 'alice');
  });
  const ref = () => doc(alice, transferDoc('alice', TRANSFER_ID));

  it('allows a rewrite that only changes uploadedAt (D10)', async () => {
    await setDoc(ref(), transferData());
    await assertSucceeds(setDoc(ref(), transferData()));
  });

  it('denies a rewrite that changes outcome', async () => {
    await setDoc(ref(), transferData());
    await assertFails(setDoc(ref(), { ...transferData(), outcome: 'failed' }));
  });
});

describe('R8 list queries', () => {
  before(() => {
    alice = dbAs(env, 'alice');
  });

  it('allows limit(100), denies limit(101) and no limit', async () => {
    await seedTree('alice');
    for (const path of colPaths('alice')) {
      const col = collection(alice, path);
      await assertSucceeds(getDocs(query(col, limit(100))));
      await assertFails(getDocs(query(col, limit(101))));
      await assertFails(getDocs(col));
    }
  });

  it('allows the history query: newest finishedAt first, one page', async () => {
    await seedTree('alice');
    const q = query(
      collection(alice, transfersCol('alice')),
      orderBy('finishedAt', 'desc'),
      limit(50),
    );
    const snap = await assertSucceeds(getDocs(q));
    assert.equal(snap.size, 1);
  });
});

describe('R9 owner delete', () => {
  it('allows the owner to delete at every level', async () => {
    await seedTree('alice');
    alice = dbAs(env, 'alice');
    const paths = docPaths('alice');
    for (const path of [paths.transfer, paths.pair, paths.device, paths.user]) {
      await assertSucceeds(deleteDoc(doc(alice, path)));
    }
  });
});
