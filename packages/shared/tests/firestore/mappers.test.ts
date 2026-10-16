import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  deviceFromFirestore,
  deviceToFirestore,
  pairFromFirestore,
  pairToFirestore,
  transferFromFirestore,
  transferToFirestore,
  userFromFirestore,
  userToFirestore,
} from '../../src/firestore/mappers';
import {
  DEVICE_UUID,
  FakeTimestamp,
  NOW,
  PEER_UUID,
  SERVER_TIMESTAMP,
  TRANSFER_ID,
  fakeAdapter as ts,
  sampleDevice,
  sampleFile,
  samplePair,
  sampleRecord,
  sampleUser,
} from './testData';

describe('user mapper', () => {
  it('round-trips', () => {
    const user = sampleUser();
    const doc = userToFirestore(user, ts);
    expect(doc).toEqual({
      email: user.email,
      displayName: user.displayName,
      createdAt: new FakeTimestamp(user.createdAt),
    });
    expect(userFromFirestore(user.uid, doc, ts)).toEqual(user);
  });

  it('trims the display name', () => {
    const doc = userToFirestore(
      { ...sampleUser(), displayName: '  Alice ' },
      ts,
    );
    expect(doc.displayName).toBe('Alice');
  });

  it('rejects a whitespace-only display name after trimming', () => {
    expect(() =>
      userToFirestore({ ...sampleUser(), displayName: '   ' }, ts),
    ).toThrow(ZodError);
  });
});

describe('device mapper', () => {
  it('round-trips', () => {
    const device = sampleDevice();
    const doc = deviceToFirestore(device, ts);
    expect(Object.keys(doc).sort()).toEqual([
      'createdAt',
      'deviceUuid',
      'label',
      'lastSeenAt',
      'platform',
    ]);
    expect(doc.deviceUuid).toBe(DEVICE_UUID); // stored with its own id
    expect(deviceFromFirestore(DEVICE_UUID, doc, ts)).toEqual(device);
  });

  it('trims the label', () => {
    expect(
      deviceToFirestore({ ...sampleDevice(), label: ' Pixel 7\n' }, ts).label,
    ).toBe('Pixel 7');
  });

  it('throws on a label too long after trimming', () => {
    expect(() =>
      deviceToFirestore({ ...sampleDevice(), label: 'x'.repeat(41) }, ts),
    ).toThrow(ZodError);
  });

  it('rejects a stored doc whose timestamp is not a timestamp', () => {
    const doc = { ...deviceToFirestore(sampleDevice(), ts), createdAt: NOW };
    expect(() => deviceFromFirestore(DEVICE_UUID, doc, ts)).toThrow(TypeError);
  });
});

describe('pair mapper', () => {
  it('round-trips and trims the peer label', () => {
    const pair = samplePair();
    const doc = pairToFirestore(
      { ...pair, peerLabel: ` ${pair.peerLabel} ` },
      ts,
    );
    expect(Object.keys(doc).sort()).toEqual([
      'lastUsedAt',
      'pairedAt',
      'peerLabel',
      'peerPlatform',
      'peerUuid',
    ]);
    expect(doc.peerUuid).toBe(PEER_UUID); // stored with its own id
    expect(doc.peerLabel).toBe(pair.peerLabel);
    expect(pairFromFirestore(PEER_UUID, doc, ts)).toEqual(pair);
  });
});

describe('transfer mapper', () => {
  it('writes exactly the stored fields, with a server uploadedAt', () => {
    const doc = transferToFirestore(sampleRecord(3), ts, NOW);
    expect(Object.keys(doc).sort()).toEqual([
      'deviceUuid',
      'direction',
      'fileCount',
      'files',
      'finishedAt',
      'outcome',
      'peerLabel',
      'peerUuid',
      'relayed',
      'startedAt',
      'totalBytes',
      'uploadedAt',
    ]);
    expect(doc.uploadedAt).toBe(SERVER_TIMESTAMP);
    expect(doc.files).toHaveLength(3);
  });

  it('drops synced, uploadedAt, fileId and compressed', () => {
    const record = {
      ...sampleRecord(1),
      synced: true,
      uploadedAt: NOW,
      files: [{ ...sampleFile(0), fileId: 'f1', compressed: true }],
    };
    const doc = transferToFirestore(record, ts, NOW);
    expect(doc).not.toHaveProperty('synced');
    expect(doc.uploadedAt).toBe(SERVER_TIMESTAMP);
    expect(Object.keys(doc.files[0]).sort()).toEqual([
      'mimeType',
      'name',
      'sha256',
      'sizeBytes',
    ]);
  });

  it('lowercases sha256 and trims names and the peer label', () => {
    const record = sampleRecord(1);
    record.peerLabel = ' Windows PC ';
    record.files = [
      { ...sampleFile(0), name: ' a.txt ', sha256: 'ABCDEF'.padEnd(64, 'F') },
    ];
    const doc = transferToFirestore(record, ts, NOW);
    expect(doc.peerLabel).toBe('Windows PC');
    expect(doc.files[0].name).toBe('a.txt');
    expect(doc.files[0].sha256).toBe('abcdef'.padEnd(64, 'f'));
  });

  it('throws on an invalid record before anything is written', () => {
    expect(() =>
      transferToFirestore({ ...sampleRecord(1), fileCount: 2 }, ts, NOW),
    ).toThrow(ZodError);
    expect(() =>
      transferToFirestore(
        { ...sampleRecord(1), finishedAt: NOW + 600_000 },
        ts,
        NOW,
      ),
    ).toThrow(ZodError);
  });

  it('a file without sha256 (transfer not completed) is stored without the key', () => {
    const { sha256: _, ...file } = sampleFile(0);
    const record = {
      ...sampleRecord(1),
      outcome: 'declined' as const,
      files: [file],
    };
    const doc = transferToFirestore(record, ts, NOW);
    expect(doc.files[0]).toEqual({
      name: file.name,
      sizeBytes: file.sizeBytes,
      mimeType: file.mimeType,
    });
    expect('sha256' in doc.files[0]).toBe(false); // Firestore rejects undefined
    const read = transferFromFirestore(
      TRANSFER_ID,
      { ...doc, uploadedAt: null },
      ts,
    );
    expect(read.files).toEqual([file]);
  });

  it('round-trips; a pending uploadedAt (null) reads as absent', () => {
    const record = sampleRecord(2);
    const doc = transferToFirestore(record, ts, NOW);
    expect(
      transferFromFirestore(TRANSFER_ID, { ...doc, uploadedAt: null }, ts),
    ).toEqual(record);
    expect(
      transferFromFirestore(
        TRANSFER_ID,
        { ...doc, uploadedAt: new FakeTimestamp(NOW + 5) },
        ts,
      ),
    ).toEqual({ ...record, uploadedAt: NOW + 5 });
  });
});
