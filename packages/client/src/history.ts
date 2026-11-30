import type { PairingFailedPayload, Platform } from '@webdrop/shared';
import type { Direction, Outcome } from '@webdrop/shared/firestore';
import type { ConnectionPath } from './peer';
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
export type PairingEntry = {
  kind: 'pairing';
  /** Unique per attempt; none before Oct 15. Attempts stay local only. */
  id?: string;
  at: number;
  deviceUuid: string;
  label: string;
  platform: Platform;
  role: 'sender' | 'receiver';
  outcome: 'paired' | 'closed' | PairingFailedPayload['reason'];
};

/**
 * One file transfer with another device, logged when it ends (GOAL 3.2).
 * `deviceUuid`/`label`/`platform` are the peer's, as for a pairing.
 */
export type TransferEntry = {
  kind: 'transfer';
  /** The offer id; also the cloud doc id, `users/{uid}/transfers/{id}`. */
  id: string;
  /** When it ended. */
  at: number;
  startedAt: number;
  deviceUuid: string;
  label: string;
  platform: Platform;
  direction: Direction;
  outcome: Outcome;
  totalBytes: number;
  /** Observed ICE path. Earlier history may have no route information. */
  connectionPath?: ConnectionPath;
  /** `sha256` only when the transfer completed (checked on arrival). */
  files: {
    name: string;
    sizeBytes: number;
    mimeType: string;
    sha256?: string;
  }[];
};

export type HistoryEntry = PairingEntry | TransferEntry;

export function loadHistory(storage: Storage): HistoryEntry[] {
  return readJson<HistoryEntry[]>(storage, HISTORY_KEY, [], Array.isArray);
}

/** Just the transfers, newest first: what the History screens list. */
export function loadTransfers(storage: Storage): TransferEntry[] {
  return loadHistory(storage).filter(
    (e): e is TransferEntry => e.kind === 'transfer',
  );
}

export function addHistory(storage: Storage, entry: HistoryEntry): void {
  const history = [entry, ...loadHistory(storage)].slice(0, HISTORY_LIMIT);
  storage.set(HISTORY_KEY, JSON.stringify(history));
}

/** How a pairing or transfer ended, as a few words for the history list. */
export function historyText(entry: HistoryEntry): string {
  return entry.kind === 'transfer' ? transferText(entry) : pairingText(entry);
}

/** Who a row is with: a transfer says which way, a pairing just the device. */
export const historyWho = (entry: HistoryEntry) =>
  entry.kind === 'transfer'
    ? `${entry.direction === 'sent' ? 'To' : 'From'} ${entry.label}`
    : entry.label;

/** The label of a transfer's total: what moved, or only what was offered. */
export const transferTotal = ({ direction, outcome }: TransferEntry) =>
  outcome !== 'completed'
    ? 'Total offered'
    : direction === 'sent'
    ? 'Total sent'
    : 'Total received';

function transferText({ direction, outcome, files }: TransferEntry): string {
  const what = files.length === 1 ? files[0].name : `${files.length} files`;
  const sent = direction === 'sent';
  const text = {
    completed: `${sent ? 'Sent' : 'Received'} ${what}`,
    declined: sent ? `${what} not accepted` : `Declined ${what}`,
    cancelled: `${what} cancelled`,
    failed: `${sent ? 'Sending' : 'Receiving'} ${what} failed`,
  } satisfies Record<Outcome, string>;
  return text[outcome];
}

function pairingText({ outcome, role, label }: PairingEntry): string {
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
