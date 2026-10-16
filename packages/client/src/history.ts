import type { PairingFailedPayload, Platform } from '@webdrop/shared';
import { readJson, type Storage } from './storage';

/** DESIGN §5 `webdrop.history`: newest first, capped at 200 (DESIGN §1). */
export const HISTORY_KEY = 'webdrop.history';
export const HISTORY_LIMIT = 200;

/**
 * One pairing attempt with another device, logged when it ends. The `sender`
 * showed the PIN. `closed` means this device cancelled (sender) or declined
 * (receiver); the other outcomes come from `pairing:failed`, where
 * `cancelled` is the other side backing out.
 */
// TODO(GOAL 3.2): log `kind: 'transfer'` entries (files, sizes, accepted or
// declined, outcome) once transfer lands, and list them in the device detail.
export type HistoryEntry = {
  kind: 'pairing';
  /** Also the cloud doc id (`users/{uid}/pairings/{id}`); none before Oct 15. */
  id?: string;
  at: number;
  deviceUuid: string;
  label: string;
  platform: Platform;
  role: 'sender' | 'receiver';
  outcome: 'paired' | 'closed' | PairingFailedPayload['reason'];
};

export function loadHistory(storage: Storage): HistoryEntry[] {
  return readJson<HistoryEntry[]>(storage, HISTORY_KEY, [], Array.isArray);
}

export function addHistory(storage: Storage, entry: HistoryEntry): void {
  const history = [entry, ...loadHistory(storage)].slice(0, HISTORY_LIMIT);
  storage.set(HISTORY_KEY, JSON.stringify(history));
}

/** Adds the entries not stored yet (by id), keeping newest first. */
export function mergeHistory(storage: Storage, entries: HistoryEntry[]): void {
  const history = loadHistory(storage);
  const known = new Set(history.map(e => e.id));
  const merged = [...history, ...entries.filter(e => !known.has(e.id))]
    .sort((a, b) => b.at - a.at)
    .slice(0, HISTORY_LIMIT);
  storage.set(HISTORY_KEY, JSON.stringify(merged));
}

/** How a pairing ended, as a few words for the history list. */
export function historyText({ outcome, role, label }: HistoryEntry): string {
  if (outcome === 'closed') {
    return role === 'sender' ? 'You cancelled' : 'You declined';
  }
  if (outcome === 'cancelled') {
    return role === 'sender' ? `${label} declined` : `${label} cancelled`;
  }
  const text = {
    paired: 'Paired',
    expired: 'PIN expired',
    attempts: 'Too many wrong PINs',
    left: `${label} left the network`,
  } satisfies Record<typeof outcome, string>;
  return text[outcome];
}
