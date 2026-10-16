import { useCallback, useEffect, useRef, useState } from 'react';
import type { PeerId } from '@webdrop/shared';
import type { CreatePeer } from '../peer';
import type { RoomLink } from '../useRoom';
import {
  onIncomingTransfer,
  sendFiles,
  type IncomingTransfer,
  type OutgoingFile,
} from './controller';
import type { OfferedFile, TransferOutcome } from './transfer';

/** One transfer as a screen shows it. */
export type TransferView = {
  /** The offer id. */
  id: string;
  peer: PeerId;
  direction: 'out' | 'in';
  files: OfferedFile[];
  totalBytes: number;
  /**
   * out: waiting (for accept) -> sending -> outcome.
   * in: offered (asking you) -> receiving -> outcome.
   */
  status: 'waiting' | 'offered' | 'sending' | 'receiving' | TransferOutcome;
  /** 0-100. */
  percent: number;
  /** Bytes per second. */
  speed: number;
};

export type TransferOptions = {
  iceServers?: string[];
  /** A received file, checked (SHA-256) and whole. */
  onFile(file: OfferedFile, data: ArrayBuffer, from: PeerId): void;
  /** A transfer with `peer` finished `done`, either way. */
  onDone?(peer: PeerId): void;
};

const ENDED = new Set(['waiting', 'offered', 'sending', 'receiving']);
/** True once a transfer has an outcome. */
export const isEnded = (t: TransferView) => !ENDED.has(t.status);

/**
 * Sends and receives files over `link` (from `useRoom`), keeping a list for
 * the screen. Incoming offers wait in the list until accepted or declined.
 */
export function useTransfers(
  link: RoomLink | undefined,
  createPeer: CreatePeer,
  options: TransferOptions,
) {
  const [transfers, setTransfers] = useState<TransferView[]>([]);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const cancels = useRef(new Map<string, () => void>());
  const incoming = useRef(new Map<string, IncomingTransfer>());

  const update = useCallback(
    (id: string, change: Partial<TransferView>) =>
      setTransfers(list =>
        list.map(t => (t.id === id ? { ...t, ...change } : t)),
      ),
    [],
  );

  /** `id` is read when an event fires: a sender only learns it afterwards. */
  const events = useCallback(
    (id: () => string, peer: PeerId, running: TransferView['status']) => ({
      onProgress: ({ percent, speed }: { percent: number; speed: number }) =>
        update(id(), { status: running, percent, speed }),
      onEnd(outcome: TransferOutcome) {
        cancels.current.delete(id());
        update(id(), {
          status: outcome,
          ...(outcome === 'done' ? { percent: 100 } : {}),
        });
        if (outcome === 'done') optionsRef.current.onDone?.(peer);
      },
    }),
    [update],
  );

  useEffect(() => {
    if (!link) return;
    const deps = {
      ...link,
      createPeer,
      iceServers: optionsRef.current.iceServers,
    };
    return onIncomingTransfer(deps, transfer => {
      const { offer, from } = transfer;
      incoming.current.set(offer.offerId, transfer);
      setTransfers(list => [
        {
          id: offer.offerId,
          peer: from,
          direction: 'in',
          files: offer.files,
          totalBytes: offer.totalBytes,
          status: 'offered',
          percent: 0,
          speed: 0,
        },
        ...list,
      ]);
    });
  }, [link, createPeer]);

  /** Offers `files` to `to`. Returns an error message if it can't start. */
  const send = useCallback(
    (to: PeerId, files: OutgoingFile[]): string | undefined => {
      if (!link) return 'Not connected yet';
      // Events only fire after sendFiles returns, so `id` is set by then.
      let id = '';
      let started: ReturnType<typeof sendFiles>;
      try {
        started = sendFiles(
          { ...link, createPeer, iceServers: optionsRef.current.iceServers },
          to,
          files,
          events(() => id, to, 'sending'),
        );
      } catch (e) {
        return (e as Error).message;
      }
      const { offer, cancel } = started;
      id = offer.offerId;
      cancels.current.set(offer.offerId, cancel);
      setTransfers(list => [
        {
          id: offer.offerId,
          peer: to,
          direction: 'out',
          files: offer.files,
          totalBytes: offer.totalBytes,
          status: 'waiting',
          percent: 0,
          speed: 0,
        },
        ...list,
      ]);
      return undefined;
    },
    [link, createPeer, events],
  );

  const accept = useCallback(
    (id: string) => {
      const transfer = incoming.current.get(id);
      if (!transfer) return;
      incoming.current.delete(id);
      update(id, { status: 'receiving' });
      const { cancel } = transfer.accept({
        ...events(() => id, transfer.from, 'receiving'),
        onFile: (file, data) =>
          optionsRef.current.onFile(file, data, transfer.from),
      });
      cancels.current.set(id, cancel);
    },
    [events, update],
  );

  const decline = useCallback(
    (id: string) => {
      incoming.current.get(id)?.decline();
      incoming.current.delete(id);
      update(id, { status: 'declined' });
    },
    [update],
  );

  const cancel = useCallback((id: string) => cancels.current.get(id)?.(), []);

  /** Removes a finished transfer from the list. */
  const dismiss = useCallback(
    (id: string) => setTransfers(list => list.filter(t => t.id !== id)),
    [],
  );

  return { transfers, send, accept, decline, cancel, dismiss };
}
