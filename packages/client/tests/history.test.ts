import { expect, test } from 'vitest';
import {
  addHistory,
  HISTORY_KEY,
  HISTORY_LIMIT,
  historyText,
  historyWho,
  loadHistory,
  loadTransfers,
  transferTotal,
  type PairingEntry,
  type TransferEntry,
} from '../src/history';
import type { Storage } from '../src/storage';

const entry: PairingEntry = {
  kind: 'pairing',
  at: 0,
  deviceUuid: 'u',
  label: 'Pixel',
  platform: 'android',
  role: 'sender',
  outcome: 'paired',
};

test('keeps the newest HISTORY_LIMIT entries, newest first', () => {
  const map = new Map<string, string>();
  const storage = {
    getString: (k: string) => map.get(k),
    set: (k: string, v: string) => void map.set(k, v),
  } as Storage;
  expect(loadHistory(storage)).toEqual([]);
  for (let at = 0; at <= HISTORY_LIMIT; at++) {
    addHistory(storage, { ...entry, at });
  }
  const history = loadHistory(storage);
  expect(history).toHaveLength(HISTORY_LIMIT);
  expect(history[0].at).toBe(HISTORY_LIMIT);
  expect(history.at(-1)?.at).toBe(1);
  expect(map.has(HISTORY_KEY)).toBe(true);
});

test('loadTransfers keeps only transfers, in order', () => {
  const map = new Map<string, string>();
  const storage = {
    getString: (k: string) => map.get(k),
    set: (k: string, v: string) => void map.set(k, v),
  } as Storage;
  const sent = { kind: 'transfer', id: 'a', at: 1 } as TransferEntry;
  addHistory(storage, sent);
  addHistory(storage, entry);
  addHistory(storage, { ...sent, id: 'b', at: 2 });
  expect(loadTransfers(storage).map(t => t.id)).toEqual(['b', 'a']);
});

test('says who backed out from the role', () => {
  const text = (role: PairingEntry['role'], outcome: PairingEntry['outcome']) =>
    historyText({ ...entry, role, outcome });
  expect(text('sender', 'closed')).toBe('You cancelled');
  expect(text('receiver', 'closed')).toBe('You declined');
  expect(text('sender', 'cancelled')).toBe('Pixel declined');
  expect(text('receiver', 'cancelled')).toBe('Pixel cancelled');
  expect(text('sender', 'paired')).toBe('Paired');
});

test('says what happened to a transfer, by direction and outcome', () => {
  const transfer = (over: Partial<TransferEntry>): TransferEntry => ({
    kind: 'transfer',
    id: 'x',
    at: 1,
    startedAt: 0,
    deviceUuid: 'u',
    label: 'Pixel',
    platform: 'android',
    direction: 'sent',
    outcome: 'completed',
    totalBytes: 3,
    files: [{ name: 'a.txt', sizeBytes: 3, mimeType: 'text/plain' }],
    ...over,
  });
  expect(historyText(transfer({}))).toBe('Sent a.txt');
  expect(historyText(transfer({ direction: 'received' }))).toBe(
    'Received a.txt',
  );
  expect(historyText(transfer({ outcome: 'declined' }))).toBe(
    'a.txt not accepted',
  );
  expect(
    historyText(transfer({ direction: 'received', outcome: 'declined' })),
  ).toBe('Declined a.txt');
  expect(historyText(transfer({ outcome: 'cancelled' }))).toBe(
    'a.txt cancelled',
  );
  const two = [
    { name: 'a', sizeBytes: 1, mimeType: '' },
    { name: 'b', sizeBytes: 2, mimeType: '' },
  ];
  expect(historyText(transfer({ outcome: 'failed', files: two }))).toBe(
    'Sending 2 files failed',
  );
});

test('names who a row is with, and what its total counts', () => {
  const sent = {
    kind: 'transfer',
    label: 'Pixel',
    direction: 'sent',
    outcome: 'completed',
  } as TransferEntry;
  const received = { ...sent, direction: 'received' } as const;
  expect(historyWho(sent)).toBe('To Pixel');
  expect(historyWho(received)).toBe('From Pixel');
  expect(historyWho(entry)).toBe('Pixel');
  expect(transferTotal(sent)).toBe('Total sent');
  expect(transferTotal(received)).toBe('Total received');
  expect(transferTotal({ ...received, outcome: 'declined' })).toBe(
    'Total offered',
  );
});
