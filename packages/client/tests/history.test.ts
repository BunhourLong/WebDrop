import { expect, test } from 'vitest';
import {
  addHistory,
  HISTORY_KEY,
  HISTORY_LIMIT,
  historyText,
  loadHistory,
  type HistoryEntry,
} from '../src/history';
import type { Storage } from '../src/storage';

const entry: HistoryEntry = {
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

test('says who backed out from the role', () => {
  const text = (role: HistoryEntry['role'], outcome: HistoryEntry['outcome']) =>
    historyText({ ...entry, role, outcome });
  expect(text('sender', 'closed')).toBe('You cancelled');
  expect(text('receiver', 'closed')).toBe('You declined');
  expect(text('sender', 'cancelled')).toBe('Pixel declined');
  expect(text('receiver', 'cancelled')).toBe('Pixel cancelled');
  expect(text('sender', 'paired')).toBe('Paired');
});
