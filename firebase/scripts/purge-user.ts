/**
 * Deletes everything a user has: all of `users/{uid}` and the Auth account
 * (FIRESTORE_SETUP 1.7). For when the in-app `deleteAccount` couldn't finish;
 * Spark has no Cloud Functions to clean up server-side (D1, D12).
 *
 *   npm run purge-user -w @webdrop/firebase -- --project <id> (--uid <uid> | --email <email>) [--yes]
 *
 * Dry run by default: prints what would be deleted. Deletes only with --yes.
 * Credentials come from GOOGLE_APPLICATION_CREDENTIALS (a service-account key
 * that must never be committed). Against the emulators, set
 * FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST instead.
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  COLLECTIONS,
  devicesCol,
  transfersCol,
  userDoc,
} from '@webdrop/shared/firestore';
import { adminServices, type AdminServices } from './admin';

export type PurgeCounts = {
  user: number;
  devices: number;
  /** Paired devices, under each device's `pairings`. */
  pairings: number;
  transfers: number;
  authUser: number;
};

export type PurgeTarget = { uid?: string; email?: string };

const isNotFound = (err: unknown) =>
  typeof err === 'object' &&
  err !== null &&
  'code' in err &&
  err.code === 'auth/user-not-found';

/** The uid, and whether an Auth user exists for it. */
async function resolve({ auth }: AdminServices, target: PurgeTarget) {
  try {
    const user = target.email
      ? await auth.getUserByEmail(target.email)
      : await auth.getUser(target.uid!);
    return { uid: user.uid, authUser: true };
  } catch (err) {
    if (!isNotFound(err)) throw err;
    // Without an Auth user, the data can only be found by uid.
    if (!target.uid)
      throw new Error(
        `No Auth user with email ${target.email}; pass --uid instead.`,
      );
    return { uid: target.uid, authUser: false };
  }
}

/** Counts what `purgeUser` deletes. Device refs include ones that only have subcollections. */
export async function countUserData(
  { db }: AdminServices,
  uid: string,
  authUser: boolean,
): Promise<PurgeCounts> {
  const devices = await db.collection(devicesCol(uid)).listDocuments();
  let pairings = 0;
  for (const d of devices) {
    pairings += (
      await d.collection(COLLECTIONS.pairings).count().get()
    ).data().count;
  }
  const [user, existingDevices, transfers] = await Promise.all([
    db.doc(userDoc(uid)).get(),
    db.collection(devicesCol(uid)).count().get(),
    db.collection(transfersCol(uid)).count().get(),
  ]);
  return {
    user: user.exists ? 1 : 0,
    devices: existingDevices.data().count,
    pairings,
    transfers: transfers.data().count,
    authUser: authUser ? 1 : 0,
  };
}

/**
 * Dry run unless `yes`. Returns the counts found (and, with `yes`, deleted).
 * Data first, then the Auth user, so a failure leaves the account to retry.
 */
export async function purgeUser(
  services: AdminServices,
  target: PurgeTarget,
  yes: boolean,
) {
  const { uid, authUser } = await resolve(services, target);
  const counts = await countUserData(services, uid, authUser);
  if (yes) {
    await services.db.recursiveDelete(services.db.doc(userDoc(uid)));
    if (authUser) await services.auth.deleteUser(uid);
  }
  return { uid, counts, deleted: yes };
}

async function main() {
  const { values } = parseArgs({
    options: {
      project: { type: 'string' },
      uid: { type: 'string' },
      email: { type: 'string' },
      yes: { type: 'boolean', default: false },
    },
  });
  const usage =
    'usage: purge-user --project <id> (--uid <uid> | --email <email>) [--yes]';
  if (!values.project || !values.uid === !values.email) {
    console.error(usage);
    process.exit(2);
  }
  const emulated = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  if (emulated !== Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST)) {
    console.error(
      'Set both FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST, or neither.',
    );
    process.exit(2);
  }
  if (!emulated && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.error(
      'Set GOOGLE_APPLICATION_CREDENTIALS to a service-account key for the project.',
    );
    process.exit(2);
  }

  const where = emulated
    ? `emulator ${process.env.FIRESTORE_EMULATOR_HOST}`
    : 'LIVE project';
  const result = await purgeUser(
    adminServices(values.project),
    { uid: values.uid, email: values.email },
    values.yes,
  );
  console.log(`${values.project} (${where}), uid ${result.uid}:`);
  console.table(result.counts);
  console.log(
    result.deleted
      ? 'Deleted.'
      : 'Dry run: nothing deleted. Re-run with --yes to delete.',
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
};
