import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';
import { userDoc } from '@webdrop/shared/firestore';
import { adminServices, clearEmulators } from '../scripts/admin';
import { purgeUser } from '../scripts/purge-user';
import { SEED_USERS, TRANSFERS_PER_USER, seed } from '../scripts/seed-emulator';
import { PROJECT_ID } from './helpers';

const services = adminServices(PROJECT_ID);
const { db, auth } = services;
const [alice, bob] = SEED_USERS;

const docsUnder = async (uid: string) => {
  let n = 0;
  for (const group of ['devices', 'trustedPairs', 'transfers']) {
    const snap = await db.collectionGroup(group).get();
    n += snap.docs.filter(d =>
      d.ref.path.startsWith(`${userDoc(uid)}/`),
    ).length;
  }
  return n + ((await db.doc(userDoc(uid)).get()).exists ? 1 : 0);
};

describe('purge-user', () => {
  beforeEach(async () => {
    await clearEmulators(PROJECT_ID);
    await seed(services);
  });
  after(() => clearEmulators(PROJECT_ID));

  it('dry run counts without deleting', async () => {
    const result = await purgeUser(services, { email: alice.email }, false);
    assert.equal(result.uid, alice.uid);
    assert.deepEqual(result.counts, {
      user: 1,
      devices: 2,
      trustedPairs: 3,
      transfers: TRANSFERS_PER_USER,
      authUser: 1,
    });
    assert.equal(result.deleted, false);
    assert.equal(await docsUnder(alice.uid), 1 + 2 + 3 + TRANSFERS_PER_USER);
    await auth.getUser(alice.uid);
  });

  it('--yes deletes all of the user and the Auth account, and nobody else', async () => {
    await purgeUser(services, { email: alice.email }, true);
    assert.equal(await docsUnder(alice.uid), 0);
    await assert.rejects(auth.getUser(alice.uid), {
      code: 'auth/user-not-found',
    });
    assert.equal(await docsUnder(bob.uid), 1 + 2 + 3 + TRANSFERS_PER_USER);
    await auth.getUser(bob.uid);
  });

  it('finishes data left behind after the Auth user is gone, by uid', async () => {
    await auth.deleteUser(alice.uid);
    await assert.rejects(
      purgeUser(services, { email: alice.email }, true),
      /pass --uid/,
    );
    const result = await purgeUser(services, { uid: alice.uid }, true);
    assert.equal(result.counts.authUser, 0);
    assert.equal(await docsUnder(alice.uid), 0);
  });

  it('is safe to run again', async () => {
    await purgeUser(services, { uid: alice.uid }, true);
    const again = await purgeUser(services, { uid: alice.uid }, true);
    assert.deepEqual(again.counts, {
      user: 0,
      devices: 0,
      trustedPairs: 0,
      transfers: 0,
      authUser: 0,
    });
  });
});
