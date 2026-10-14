import { describe, expect, it } from 'vitest';
import {
  CLOCK_SKEW_MS,
  MAX_FILES_PER_OFFER,
} from '../../src/firestore/constants';
import {
  deviceIdentitySchema,
  historyRecordSchema,
  historyRecordWriteSchema,
  trustedPairSchema,
  userAccountSchema,
} from '../../src/firestore/schemas';
import {
  NOW,
  sampleDevice,
  sampleFile,
  samplePair,
  sampleRecord,
  sampleUser,
} from './testData';

const ok = (r: { success: boolean }) => expect(r.success).toBe(true);
const bad = (r: { success: boolean }) => expect(r.success).toBe(false);

describe('userAccountSchema', () => {
  it('accepts a valid user, with or without a display name', () => {
    ok(userAccountSchema.safeParse(sampleUser()));
    ok(userAccountSchema.safeParse({ ...sampleUser(), displayName: null }));
  });

  it.each([
    ['empty display name', { displayName: '' }],
    ['41-char display name', { displayName: 'x'.repeat(41) }],
    ['untrimmed display name', { displayName: ' Alice' }],
    ['bad email', { email: 'alice' }],
    ['fractional createdAt', { createdAt: 1.5 }],
  ])('rejects %s', (_, patch) => {
    bad(userAccountSchema.safeParse({ ...sampleUser(), ...patch }));
  });
});

describe('deviceIdentitySchema', () => {
  it('accepts a valid device', () =>
    ok(deviceIdentitySchema.safeParse(sampleDevice())));

  it.each([
    ['non-v4 uuid', { deviceUuid: '0b6f1c4e-3d2a-1f5b-8c7d-1e2f3a4b5c6d' }],
    ['uppercase uuid', { deviceUuid: '0B6F1C4E-3D2A-4F5B-8C7D-1E2F3A4B5C6D' }],
    ['empty label', { label: '' }],
    ['41-char label', { label: 'x'.repeat(41) }],
    ['untrimmed label', { label: 'Pixel 7 ' }],
    ['bad platform', { platform: 'beos' }],
    ['negative lastSeenAt', { lastSeenAt: -1 }],
  ])('rejects %s', (_, patch) => {
    bad(deviceIdentitySchema.safeParse({ ...sampleDevice(), ...patch }));
  });

  it('accepts a 40-char label', () => {
    ok(
      deviceIdentitySchema.safeParse({
        ...sampleDevice(),
        label: 'x'.repeat(40),
      }),
    );
  });
});

describe('trustedPairSchema', () => {
  it('accepts a valid pair', () =>
    ok(trustedPairSchema.safeParse(samplePair())));

  it.each([
    ['bad peer uuid', { peerUuid: 'nope' }],
    ['untrimmed peer label', { peerLabel: ' PC' }],
    ['bad peer platform', { peerPlatform: 'web' }],
    ['missing pairedAt', { pairedAt: undefined }],
  ])('rejects %s', (_, patch) => {
    bad(trustedPairSchema.safeParse({ ...samplePair(), ...patch }));
  });
});

describe('historyRecordSchema', () => {
  it('accepts 1 and MAX_FILES_PER_OFFER files', () => {
    ok(historyRecordSchema.safeParse(sampleRecord(1)));
    ok(historyRecordSchema.safeParse(sampleRecord(MAX_FILES_PER_OFFER)));
  });

  it('rejects 0 and MAX_FILES_PER_OFFER + 1 files', () => {
    bad(
      historyRecordSchema.safeParse({
        ...sampleRecord(1),
        files: [],
        fileCount: 0,
      }),
    );
    bad(historyRecordSchema.safeParse(sampleRecord(MAX_FILES_PER_OFFER + 1)));
  });

  it.each([
    ['fileCount mismatch', { fileCount: 2 }],
    ['bad outcome', { outcome: 'paused' }],
    ['bad direction', { direction: 'both' }],
    ['negative totalBytes', { totalBytes: -1 }],
    ['finishedAt before startedAt', { startedAt: NOW + 1 }],
    ['non-boolean relayed', { relayed: 'no' }],
  ])('rejects %s', (_, patch) => {
    bad(historyRecordSchema.safeParse({ ...sampleRecord(1), ...patch }));
  });

  it.each([
    ['10-char sha256 (U4.4)', { sha256: 'abcdef0123' }],
    ['uppercase sha256', { sha256: 'A'.repeat(64) }],
    ['empty name', { name: '' }],
    ['256-char name', { name: 'x'.repeat(256) }],
    ['256-char mimeType', { mimeType: 'x'.repeat(256) }],
    ['non-integer sizeBytes', { sizeBytes: 1.5 }],
  ])('rejects a file with %s', (_, patch) => {
    const record = sampleRecord(1);
    record.files = [{ ...sampleFile(0), ...patch }];
    bad(historyRecordSchema.safeParse(record));
  });

  it('accepts an empty mimeType', () => {
    const record = sampleRecord(1);
    record.files = [{ ...sampleFile(0), mimeType: '' }];
    ok(historyRecordSchema.safeParse(record));
  });
});

describe('historyRecordWriteSchema', () => {
  it('allows finishedAt up to CLOCK_SKEW_MS ahead of now', () => {
    const record = { ...sampleRecord(1), finishedAt: NOW + CLOCK_SKEW_MS };
    ok(historyRecordWriteSchema(NOW).safeParse(record));
  });

  it('rejects finishedAt 10 minutes ahead of now', () => {
    const record = { ...sampleRecord(1), finishedAt: NOW + 10 * 60_000 };
    bad(historyRecordWriteSchema(NOW).safeParse(record));
  });
});
