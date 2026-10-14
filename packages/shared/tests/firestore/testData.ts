/**
 * Valid sample records and a fake timestamp adapter, for this package's
 * tests and firebase/tests. Not exported from the package index.
 */
import type { TimestampAdapter } from '../../src/firestore/mappers';
import type {
  DeviceIdentity,
  FileDescriptor,
  HistoryRecord,
  TrustedPair,
  UserAccount,
} from '../../src/firestore/schemas';

export class FakeTimestamp {
  constructor(readonly ms: number) {}
}
export const SERVER_TIMESTAMP = Symbol('serverTimestamp');

export const fakeAdapter: TimestampAdapter<
  FakeTimestamp,
  typeof SERVER_TIMESTAMP
> = {
  fromMillis: ms => new FakeTimestamp(ms),
  toMillis: value => {
    if (!(value instanceof FakeTimestamp))
      throw new TypeError('not a timestamp');
    return value.ms;
  },
  serverTimestamp: () => SERVER_TIMESTAMP,
};

export const NOW = Date.UTC(2026, 9, 13, 12, 0, 0);

export const DEVICE_UUID = '0b6f1c4e-3d2a-4f5b-8c7d-1e2f3a4b5c6d';
export const PEER_UUID = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d';
export const TRANSFER_ID = '5f2e3d4c-1b0a-4c9d-a8e7-f6e5d4c3b2a1';

export const sampleUser = (): UserAccount => ({
  uid: 'alice',
  email: 'alice@webdrop.test',
  displayName: 'Alice',
  createdAt: NOW - 86_400_000,
});

export const sampleDevice = (): DeviceIdentity => ({
  deviceUuid: DEVICE_UUID,
  label: 'Pixel 7',
  platform: 'android',
  createdAt: NOW - 86_400_000,
  lastSeenAt: NOW,
});

export const samplePair = (): TrustedPair => ({
  peerUuid: PEER_UUID,
  peerLabel: 'Windows PC',
  peerPlatform: 'windows',
  pairedAt: NOW - 3_600_000,
  lastUsedAt: NOW,
});

export const sampleFile = (i = 0): FileDescriptor => ({
  name: `photo-${i}.jpg`,
  sizeBytes: 1000 + i,
  mimeType: 'image/jpeg',
  sha256: i.toString(16).padStart(64, 'a'),
});

export const sampleRecord = (fileCount = 1): HistoryRecord => {
  const files = Array.from({ length: fileCount }, (_, i) => sampleFile(i));
  return {
    id: TRANSFER_ID,
    deviceUuid: DEVICE_UUID,
    direction: 'sent',
    peerUuid: PEER_UUID,
    peerLabel: 'Windows PC',
    outcome: 'completed',
    fileCount,
    totalBytes: files.reduce((n, f) => n + f.sizeBytes, 0),
    relayed: false,
    startedAt: NOW - 60_000,
    finishedAt: NOW,
    files,
  };
};
