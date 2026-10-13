import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  UUID_V4_REGEX,
  devicesCol,
  transferFromFirestore,
  transfersCol,
} from '@webdrop/shared/firestore';
import {
  adminServices,
  adminTs,
  clearEmulators,
  emulatorEnvProblem,
} from '../scripts/admin';
import {
  SEED_USERS,
  TRANSFERS_PER_USER,
  seed,
  seedUuid,
} from '../scripts/seed-emulator';
import { PROJECT_ID } from './helpers';

const services = adminServices(PROJECT_ID);
const { db, auth } = services;

describe('seed-emulator', () => {
  before(() => clearEmulators(PROJECT_ID));
  after(() => clearEmulators(PROJECT_ID));

  it('refuses without the emulator hosts or with a non-demo project', () => {
    assert.match(emulatorEnvProblem({}) ?? '', /FIRESTORE_EMULATOR_HOST/);
    assert.match(
      emulatorEnvProblem({
        FIRESTORE_EMULATOR_HOST: 'x',
        FIREBASE_AUTH_EMULATOR_HOST: 'x',
        GCLOUD_PROJECT: 'webdrop-prod',
      }) ?? '',
      /not a demo- project/,
    );
    assert.equal(emulatorEnvProblem(), null);
  });

  it('makes valid, stable v4 UUIDs', () => {
    assert.match(seedUuid('a'), UUID_V4_REGEX);
    assert.equal(seedUuid('a'), seedUuid('a'));
    assert.notEqual(seedUuid('a'), seedUuid('b'));
  });

  it('writes the expected documents and Auth users', async () => {
    const counts = await seed(services);
    assert.deepEqual(counts, {
      authUsers: 2,
      users: 2,
      devices: 4,
      trustedPairs: 6,
      transfers: 2 * TRANSFERS_PER_USER,
    });

    const { users } = await auth.listUsers();
    assert.deepEqual(users.map(u => u.email).sort(), [
      'alice@webdrop.test',
      'bob@webdrop.test',
    ]);
    assert.equal((await db.collection('users').count().get()).data().count, 2);
    assert.equal(
      (await db.collectionGroup('devices').count().get()).data().count,
      4,
    );
    assert.equal(
      (await db.collectionGroup('trustedPairs').count().get()).data().count,
      6,
    );
    assert.equal(
      (await db.collectionGroup('transfers').count().get()).data().count,
      30,
    );
  });

  it('covers every outcome and direction, a relayed and a 100-file transfer, over 3 days', async () => {
    const uid = SEED_USERS[0].uid;
    const snap = await db.collection(transfersCol(uid)).get();
    const records = snap.docs.map(d =>
      transferFromFirestore(d.id, d.data(), adminTs),
    );
    assert.deepEqual(
      new Set(records.map(r => r.outcome)),
      new Set(['completed', 'declined', 'cancelled', 'failed']),
    );
    assert.deepEqual(
      new Set(records.map(r => r.direction)),
      new Set(['sent', 'received']),
    );
    assert.ok(records.some(r => r.relayed));
    assert.ok(records.some(r => r.fileCount === 100));
    assert.ok(records.some(r => r.fileCount > 1 && r.fileCount < 100));
    const span =
      Math.max(...records.map(r => r.finishedAt)) -
      Math.min(...records.map(r => r.finishedAt));
    assert.ok(span > 2 * 86_400_000 && span < 3 * 86_400_000, `span ${span}`);
    assert.ok(records.every(r => r.uploadedAt !== undefined));
  });

  it('gives identical ids on a second run', async () => {
    const ids = async () =>
      (await db.collection(devicesCol(SEED_USERS[0].uid)).get()).docs
        .map(d => d.id)
        .sort();
    const first = await ids();
    await clearEmulators(PROJECT_ID);
    await seed(services);
    assert.deepEqual(await ids(), first);
  });
});
