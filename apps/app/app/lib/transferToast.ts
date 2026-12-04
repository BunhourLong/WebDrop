import { Platform } from 'react-native';
import { isEnded, type TransferView } from '@webdrop/client';

export type ToastNote = {
  message: string;
  kind: 'success' | 'error' | 'neutral';
  action?: { label: string; onPress(): void };
};

/** Why a transfer failed, in words; anything else gets "Try again." */
const REASONS: Record<string, string> = {
  CHANNEL_LOST: 'The connection dropped.',
  HASH_MISMATCH: 'The file arrived damaged and was discarded.',
};

/** Not failures: someone chose to stop, or nobody answered. No toast
 * (except the other side declining what we sent, handled first). */
const QUIET = new Set(['declined', 'cancelled', 'expired']);

/**
 * The toast for a transfer that just ended, or undefined: success when it
 * completed, error when it broke; none while it runs or when someone chose
 * to stop it.
 */
export function transferToast(
  t: TransferView,
  label: string,
): ToastNote | undefined {
  const what =
    t.files.length === 1 ? t.files[0].name : `${t.files.length} files`;
  const sent = t.direction === 'out';
  if (t.status === 'done') {
    // Android saves each file itself and toasts "Saved … to …" just before.
    if (!sent && Platform.OS === 'android') return undefined;
    return {
      kind: 'success',
      message: sent
        ? `Sent ${what} to ${label}`
        : `Received ${what} from ${label}`,
    };
  }
  // The other side said no to what we sent: worth knowing, not an error.
  if (sent && t.status === 'declined') {
    return { kind: 'neutral', message: `${label} declined ${what}` };
  }
  if (QUIET.has(t.status) || !isEnded(t)) return undefined;
  return {
    kind: 'error',
    message: `${
      sent ? `Couldn't send ${what} to` : `Couldn't receive ${what} from`
    } ${label}. ${REASONS[t.status] ?? 'Try again.'}`,
  };
}

/** The drop mid-transfer: shown at once while the transfer keeps retrying. */
export function interruptedToast(label: string): ToastNote {
  return {
    kind: 'error',
    message: `Connection lost. Reconnecting to ${label}…`,
  };
}

export function nextTransferToast(
  transfers: TransferView[],
  toasted: Map<string, TransferView['status']>,
  labelOf: (t: TransferView) => string,
): ToastNote | undefined {
  let latest: ToastNote | undefined;
  for (const t of transfers) {
    if (toasted.get(t.id) === t.status) continue;
    const label = labelOf(t);
    // The list already shows "interrupted"; the toast makes the drop
    // visible at once even when that row is below the fold.
    const note =
      transferToast(t, label) ??
      (t.status === 'interrupted' ? interruptedToast(label) : undefined);
    if (!note) {
      if (t.status === 'sending' || t.status === 'receiving')
        toasted.delete(t.id);
      continue;
    }
    toasted.set(t.id, t.status);
    latest = note;
  }
  return latest;
}

export type Outcome = { kind: 'success' | 'error' | 'neutral'; text: string };

/**
 * How a finished transfer ended, for its notification row: the same words and
 * success / error split as its toast, plus the quiet endings the toast skips.
 */
export function transferOutcome(t: TransferView): Outcome {
  const sent = t.direction === 'out';
  if (t.status === 'done') {
    return {
      kind: 'success',
      text: `${sent ? 'Sent' : 'Received'} and verified`,
    };
  }
  if (t.status === 'declined') {
    return { kind: 'neutral', text: sent ? 'Not accepted' : 'You declined' };
  }
  if (t.status === 'cancelled') return { kind: 'neutral', text: 'Cancelled' };
  if (t.status === 'expired') {
    return { kind: 'neutral', text: 'Not answered in time' };
  }
  return {
    kind: 'error',
    text: `Failed. ${REASONS[t.status] ?? 'Try again.'}`,
  };
}
