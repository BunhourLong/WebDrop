/**
 * Fills the local emulators with two users and their devices, pairs and
 * transfer history (FIRESTORE_SETUP 1.6). Emulator only:
 *
 *   npm run firebase:emulators     (one terminal)
 *   npm run firebase:seed          (another)
 *
 * Refuses to run unless both emulator hosts are set and the project is a
 * `demo-` project. Clears the emulators first. Ids and contents are the same
 * on every run; times are relative to the current hour, so History always
 * has Today / Yesterday / earlier.
 *
 * Sign in as alice@webdrop.test or bob@webdrop.test, password password123.
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  deviceDoc,
  deviceToFirestore,
  pairDoc,
  pairToFirestore,
  transferDoc,
  transferToFirestore,
  userDoc,
  userToFirestore,
  type DeviceIdentity,
  type Direction,
  type FileDescriptor,
  type HistoryRecord,
  type Outcome,
  type TrustedPair,
  type UserAccount,
} from '@webdrop/shared/firestore';
import {
  adminServices,
  adminTs,
  clearEmulators,
  emulatorEnvProblem,
  type AdminServices,
} from './admin';

export const SEED_PASSWORD = 'password123';
export const TRANSFERS_PER_USER = 15;

const HOUR = 3_600_000;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** A valid lowercase v4 UUID derived from `name`, the same on every run. */
export function seedUuid(name: string): string {
  const h = sha256(`webdrop-seed:${name}`).slice(0, 32).split('');
  h[12] = '4';
  h[16] = '89ab'[parseInt(h[16], 16) % 4];
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(
    16,
    20,
  )}-${s.slice(20)}`;
}

type SeedDevice = Omit<DeviceIdentity, 'createdAt' | 'lastSeenAt'>;
type SeedUser = {
  uid: string;
  email: string;
  displayName: string;
  devices: SeedDevice[];
};

const device = (
  key: string,
  label: string,
  platform: DeviceIdentity['platform'],
): SeedDevice => ({
  deviceUuid: seedUuid(key),
  label,
  platform,
});

export const SEED_USERS: SeedUser[] = [
  {
    uid: 'seed-alice',
    email: 'alice@webdrop.test',
    displayName: 'Alice',
    devices: [
      device('alice-pixel', 'Pixel 7 — Alice', 'android'),
      device('alice-pc', 'Windows PC — Alice', 'windows'),
    ],
  },
  {
    uid: 'seed-bob',
    email: 'bob@webdrop.test',
    displayName: 'Bob',
    devices: [
      device('bob-galaxy', 'Galaxy S23 — Bob', 'android'),
      device('bob-mac', 'MacBook Air — Bob', 'macos'),
    ],
  },
];

const [alice, bob] = SEED_USERS;

/** [owner device, peer device]: each pair is stored under the owner's device. */
const PAIRS: [SeedDevice, SeedDevice][] = [
  [alice.devices[0], alice.devices[1]],
  [alice.devices[1], alice.devices[0]],
  [alice.devices[0], bob.devices[0]],
  [bob.devices[0], bob.devices[1]],
  [bob.devices[1], bob.devices[0]],
  [bob.devices[0], alice.devices[0]],
];

const SAMPLE_FILES: [string, string][] = [
  ['IMG_2041.jpg', 'image/jpeg'],
  ['Quarterly report.pdf', 'application/pdf'],
  ['notes.txt', 'text/plain'],
  ['voice-memo.m4a', 'audio/mp4'],
  ['clip.mp4', 'video/mp4'],
  ['backup.webdrop', ''],
];

const OUTCOMES: Outcome[] = ['completed', 'declined', 'cancelled', 'failed'];

function files(owner: string, k: number, count: number): FileDescriptor[] {
  return Array.from({ length: count }, (_, i) => {
    const [name, mimeType] = SAMPLE_FILES[(k + i) % SAMPLE_FILES.length];
    const unique =
      count > 1 ? name.replace(/(\.\w+)?$/, ` (${i + 1})$1`) : name;
    return {
      name: unique,
      mimeType,
      sizeBytes: 10_000 + ((k * 7919 + i * 104_729) % 5_000_000),
      sha256: sha256(`${owner}/${k}/${i}`),
    };
  });
}

/** k = 0 is the newest; the oldest is about 2.8 days back. */
function transfers(user: SeedUser, anchor: number): HistoryRecord[] {
  const peers = SEED_USERS.flatMap(u => u.devices);
  return Array.from({ length: TRANSFERS_PER_USER }, (_, k) => {
    const self = user.devices[k % 2];
    const others = peers.filter(p => p.deviceUuid !== self.deviceUuid);
    const peer = others[k % others.length];
    const count = k === 5 ? 100 : k === 1 ? 5 : 1 + (k % 2);
    const list = files(user.uid, k, count);
    const finishedAt = anchor - k * 4.5 * HOUR - (k % 3) * 600_000;
    const direction: Direction = k % 2 === 0 ? 'sent' : 'received';
    return {
      id: seedUuid(`${user.uid}/transfer/${k}`),
      deviceUuid: self.deviceUuid,
      direction,
      peerUuid: peer.deviceUuid,
      peerLabel: peer.label,
      outcome: OUTCOMES[k % OUTCOMES.length],
      fileCount: list.length,
      totalBytes: list.reduce((n, f) => n + f.sizeBytes, 0),
      relayed: k === 3,
      startedAt: finishedAt - (5 + k * 8) * 1000,
      finishedAt,
      files: list,
    };
  });
}

export type SeedCounts = {
  authUsers: number;
  users: number;
  devices: number;
  /** Paired devices, under each device's `pairings`. */
  pairings: number;
  transfers: number;
};

/** Writes the seed data. Every document goes through the shared mappers. */
export async function seed(
  { db, auth }: AdminServices,
  now = Date.now(),
): Promise<SeedCounts> {
  const anchor = Math.floor(now / HOUR) * HOUR;
  const createdAt = anchor - 30 * 24 * HOUR;
  const counts: SeedCounts = {
    authUsers: 0,
    users: 0,
    devices: 0,
    pairings: 0,
    transfers: 0,
  };
  const byUuid = new Map(
    SEED_USERS.flatMap(u => u.devices.map(d => [d.deviceUuid, u] as const)),
  );

  for (const user of SEED_USERS) {
    await auth.createUser({
      uid: user.uid,
      email: user.email,
      password: SEED_PASSWORD,
      displayName: user.displayName,
    });
    counts.authUsers++;

    const batch = db.batch();
    const account: UserAccount = { ...user, createdAt };
    batch.set(db.doc(userDoc(user.uid)), userToFirestore(account, adminTs));
    counts.users++;
    for (const d of user.devices) {
      const identity: DeviceIdentity = { ...d, createdAt, lastSeenAt: anchor };
      batch.set(
        db.doc(deviceDoc(user.uid, d.deviceUuid)),
        deviceToFirestore(identity, adminTs),
      );
      counts.devices++;
    }
    for (const [owner, peer] of PAIRS) {
      if (byUuid.get(owner.deviceUuid) !== user) continue;
      const pair: TrustedPair = {
        peerUuid: peer.deviceUuid,
        peerLabel: peer.label,
        peerPlatform: peer.platform,
        pairedAt: createdAt + 24 * HOUR,
        lastUsedAt: anchor - 2 * HOUR,
      };
      batch.set(
        db.doc(pairDoc(user.uid, owner.deviceUuid, peer.deviceUuid)),
        pairToFirestore(pair, adminTs),
      );
      counts.pairings++;
    }
    for (const record of transfers(user, anchor)) {
      batch.set(
        db.doc(transferDoc(user.uid, record.id)),
        transferToFirestore(record, adminTs, now),
      );
      counts.transfers++;
    }
    await batch.commit();
  }
  return counts;
}

async function main() {
  const problem = emulatorEnvProblem();
  if (problem) {
    console.error(
      `Refusing to seed: ${problem}.\n` +
        'The seed only runs against the local emulators with a demo- project. ' +
        'Start them with `npm run firebase:emulators`, then run `npm run firebase:seed`.',
    );
    process.exit(1);
  }
  const projectId = process.env.GCLOUD_PROJECT!;
  await clearEmulators(projectId);
  const counts = await seed(adminServices(projectId));
  console.log(`Seeded ${projectId}:`, counts);
  console.log(
    `Sign in as ${SEED_USERS.map(u => u.email).join(
      ' or ',
    )}, password ${SEED_PASSWORD}.`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
};
