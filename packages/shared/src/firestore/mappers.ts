/**
 * Platform-neutral converters between the app-side types (ms timestamps) and
 * the stored documents (Firestore Timestamps). The SDK specifics come in
 * through a `TimestampAdapter`, so the web SDK, React Native Firebase and the
 * Admin SDK share this code.
 *
 * `*ToFirestore` normalises (trims labels and names, lowercases hashes),
 * validates with the shared schemas and throws a ZodError on a bad record.
 * `*FromFirestore` validates what it reads the same way.
 */
import type { Platform } from '../events';
import {
  deviceIdentitySchema,
  historyRecordSchema,
  historyRecordWriteSchema,
  pairingRecordSchema,
  trustedPairSchema,
  userAccountSchema,
  type DeviceIdentity,
  type Direction,
  type FileDescriptor,
  type HistoryRecord,
  type Outcome,
  type PairingRecord,
  type TrustedPair,
  type UserAccount,
} from './schemas';

/**
 * The SDK's timestamp type `T` and its server-timestamp sentinel `S`.
 * `toMillis` must throw on anything that isn't a `T`.
 */
export interface TimestampAdapter<T, S = unknown> {
  fromMillis(ms: number): T;
  toMillis(value: unknown): number;
  serverTimestamp(): S;
}

/** A document's fields as any SDK returns them. */
export type DocumentFields = Record<string, unknown>;

export type UserDoc<T> = {
  email: string | null;
  displayName: string | null;
  createdAt: T;
};

export type DeviceDoc<T> = {
  label: string;
  platform: Platform;
  createdAt: T;
  lastSeenAt: T;
};

export type PairDoc<T> = {
  peerLabel: string;
  peerPlatform: Platform;
  pairedAt: T;
  lastUsedAt: T;
};

export type FileDoc = {
  name: string;
  sizeBytes: number;
  mimeType: string;
  sha256: string;
};

export type TransferDoc<T, S> = {
  deviceUuid: string;
  direction: Direction;
  peerUuid: string;
  peerLabel: string;
  outcome: Outcome;
  fileCount: number;
  totalBytes: number;
  relayed: boolean;
  startedAt: T;
  finishedAt: T;
  uploadedAt: S;
  files: FileDoc[];
};

export type PairingDoc<T> = Omit<PairingRecord, 'id' | 'at'> & { at: T };

/** D14 / D15: what the rules can only reject, the client fixes. */
const trim = (s: string) => s.trim();
const trimNullable = (s: string | null) => (s === null ? null : s.trim());

/* ------------------------------- users/{uid} ------------------------------ */

export function userToFirestore<T>(
  user: UserAccount,
  ts: TimestampAdapter<T>,
): UserDoc<T> {
  const u = userAccountSchema.parse({
    ...user,
    displayName: trimNullable(user.displayName),
  });
  return {
    email: u.email,
    displayName: u.displayName,
    createdAt: ts.fromMillis(u.createdAt),
  };
}

export function userFromFirestore<T>(
  uid: string,
  data: DocumentFields,
  ts: TimestampAdapter<T>,
): UserAccount {
  return userAccountSchema.parse({
    uid,
    email: data.email,
    displayName: data.displayName,
    createdAt: ts.toMillis(data.createdAt),
  });
}

/* -------------------------------- devices --------------------------------- */

export function deviceToFirestore<T>(
  device: DeviceIdentity,
  ts: TimestampAdapter<T>,
): DeviceDoc<T> {
  const d = deviceIdentitySchema.parse({
    ...device,
    label: trim(device.label),
  });
  return {
    label: d.label,
    platform: d.platform,
    createdAt: ts.fromMillis(d.createdAt),
    lastSeenAt: ts.fromMillis(d.lastSeenAt),
  };
}

export function deviceFromFirestore<T>(
  deviceUuid: string,
  data: DocumentFields,
  ts: TimestampAdapter<T>,
): DeviceIdentity {
  return deviceIdentitySchema.parse({
    deviceUuid,
    label: data.label,
    platform: data.platform,
    createdAt: ts.toMillis(data.createdAt),
    lastSeenAt: ts.toMillis(data.lastSeenAt),
  });
}

/* ------------------------------ trustedPairs ------------------------------ */

export function pairToFirestore<T>(
  pair: TrustedPair,
  ts: TimestampAdapter<T>,
): PairDoc<T> {
  const p = trustedPairSchema.parse({
    ...pair,
    peerLabel: trim(pair.peerLabel),
  });
  return {
    peerLabel: p.peerLabel,
    peerPlatform: p.peerPlatform,
    pairedAt: ts.fromMillis(p.pairedAt),
    lastUsedAt: ts.fromMillis(p.lastUsedAt),
  };
}

export function pairFromFirestore<T>(
  peerUuid: string,
  data: DocumentFields,
  ts: TimestampAdapter<T>,
): TrustedPair {
  return trustedPairSchema.parse({
    peerUuid,
    peerLabel: data.peerLabel,
    peerPlatform: data.peerPlatform,
    pairedAt: ts.toMillis(data.pairedAt),
    lastUsedAt: ts.toMillis(data.lastUsedAt),
  });
}

/* ------------------------------- transfers -------------------------------- */

const normaliseFile = (f: FileDescriptor): FileDescriptor => ({
  ...f,
  name: trim(f.name),
  sha256: f.sha256.toLowerCase(),
});

/**
 * The document for `record`, with `uploadedAt` as the server-timestamp
 * sentinel (D9). `synced`, `uploadedAt`, `fileId` and `compressed` from the
 * record are dropped. `now` is the device clock, for the future check.
 */
export function transferToFirestore<T, S>(
  record: HistoryRecord,
  ts: TimestampAdapter<T, S>,
  now = Date.now(),
): TransferDoc<T, S> {
  const r = historyRecordWriteSchema(now).parse({
    ...record,
    peerLabel: trim(record.peerLabel),
    files: record.files.map(normaliseFile),
  });
  return {
    deviceUuid: r.deviceUuid,
    direction: r.direction,
    peerUuid: r.peerUuid,
    peerLabel: r.peerLabel,
    outcome: r.outcome,
    fileCount: r.fileCount,
    totalBytes: r.totalBytes,
    relayed: r.relayed,
    startedAt: ts.fromMillis(r.startedAt),
    finishedAt: ts.fromMillis(r.finishedAt),
    uploadedAt: ts.serverTimestamp(),
    files: r.files.map(({ name, sizeBytes, mimeType, sha256 }) => ({
      name,
      sizeBytes,
      mimeType,
      sha256,
    })),
  };
}

/**
 * `uploadedAt` is null while the server timestamp is still pending (a local
 * write), and is then left out. `synced` is the caller's to set, from the
 * snapshot's `hasPendingWrites`.
 */
export function transferFromFirestore<T>(
  id: string,
  data: DocumentFields,
  ts: TimestampAdapter<T>,
): HistoryRecord {
  return historyRecordSchema.parse({
    id,
    deviceUuid: data.deviceUuid,
    direction: data.direction,
    peerUuid: data.peerUuid,
    peerLabel: data.peerLabel,
    outcome: data.outcome,
    fileCount: data.fileCount,
    totalBytes: data.totalBytes,
    relayed: data.relayed,
    startedAt: ts.toMillis(data.startedAt),
    finishedAt: ts.toMillis(data.finishedAt),
    uploadedAt:
      data.uploadedAt === null || data.uploadedAt === undefined
        ? undefined
        : ts.toMillis(data.uploadedAt),
    files: data.files,
  });
}

/* -------------------------------- pairings -------------------------------- */

export function pairingToFirestore<T>(
  record: PairingRecord,
  ts: TimestampAdapter<T>,
): PairingDoc<T> {
  const {
    id: _,
    at,
    ...rest
  } = pairingRecordSchema.parse({
    ...record,
    peerLabel: trim(record.peerLabel),
  });
  return { ...rest, at: ts.fromMillis(at) };
}

export function pairingFromFirestore<T>(
  id: string,
  data: DocumentFields,
  ts: TimestampAdapter<T>,
): PairingRecord {
  return pairingRecordSchema.parse({
    ...data,
    id,
    at: ts.toMillis(data.at),
  });
}
