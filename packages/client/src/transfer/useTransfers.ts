import { useCallback, useEffect, useRef, useState } from 'react';
import type { Peer, PeerId } from '@webdrop/shared';
import type { Outcome } from '@webdrop/shared/firestore';
import type { RoomHooks } from '../cloud';
import { addHistory, type TransferEntry } from '../history';
import type { ConnectionPath, CreatePeer } from '../peer';
import type { Storage } from '../storage';
import { isTrusted, loadTrusted } from '../trusted';
import type { RoomLink } from '../useRoom';
import {
  onIncomingTransfer,
  sendFiles,
  type IncomingTransfer,
  type OutgoingFile,
} from './controller';
import type { FileSink, OfferedFile, TransferOutcome } from './transfer';

/** One transfer as a screen shows it. */
export type TransferView = {
  /** The offer id. */
  id: string;
  peer: PeerId;
  /** The peer's label when the transfer started, so it survives a leave. */
  peerLabel?: string;
  direction: 'out' | 'in';
  files: OfferedFile[];
  totalBytes: number;
  /**
   * out: waiting (for accept) -> sending -> outcome.
   * in: offered (asking you) -> receiving -> outcome.
   * Either side: sending/receiving -> interrupted (channel lost, resumes
   * on its own) -> sending/receiving again, or an outcome.
   */
  status:
    | 'waiting'
    | 'offered'
    | 'sending'
    | 'receiving'
    | 'interrupted'
    | TransferOutcome;
  /** 0-100. */
  percent: number;
  /** Bytes per second. */
  speed: number;
  /** When an offered transfer goes away on its own (the offer sheet's countdown). */
  expiresAt?: number;
};

export type TransferOptions = {
  iceServers?: string[];
  /** A phone: have senders bound what they queue ahead of it. */
  paceReceive?: boolean;
  /** A phone: bound what it sends ahead of the receiver, whatever the receiver asks. */
  paceSend?: boolean;
  /** A transfer with `peer` finished `done`, either way. */
  onDone?(peer: PeerId): void;
  /**
   * Where each finished transfer is logged (`webdrop.history`). Given, an
   * offer from a device not in its trusted peers is refused.
   */
  storage?: Storage;
  /** Hears each logged transfer, e.g. `cloud.roomHooks` to upload it. */
  hooks?: RoomHooks;
  /** The device behind a socket id, for the log (its uuid and label). */
  peerOf?(peer: PeerId): Peer | undefined;
} & (
  | {
      /** A received file, checked (SHA-256) and whole, in memory. */
      onFile(file: OfferedFile, data: ArrayBuffer, from: PeerId): void;
    }
  | {
      /** Streams a received file to disk; saved once checked (FileSink). */
      open(file: OfferedFile, from: PeerId, offerId: string): FileSink;
    }
);

/** What the log needs about a transfer, gathered while it runs. */
type Running = {
  peer: Peer | undefined;
  direction: TransferEntry['direction'];
  files: OfferedFile[];
  totalBytes: number;
  startedAt: number;
  sha256?: string[];
  connectionPath?: ConnectionPath;
};

/** The engine's outcome as history stores it (Outcome). */
export function historyOutcome(outcome: TransferOutcome): Outcome {
  if (outcome === 'done') return 'completed';
  // Not answered in time counts as not accepted.
  if (outcome === 'declined' || outcome === 'expired') return 'declined';
  if (outcome === 'cancelled') return 'cancelled';
  return 'failed';
}

const ACTIVE = new Set([
  'waiting',
  'offered',
  'sending',
  'receiving',
  'interrupted',
]);
/** True once a transfer has an outcome. */
export const isEnded = (t: TransferView) => !ACTIVE.has(t.status);

/** `bytes` as B / KB / MB / GB, for transfer sizes and speeds. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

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
  const resumes = useRef(new Map<string, () => void>());
  const incoming = useRef(new Map<string, IncomingTransfer>());
  const running = useRef(new Map<string, Running>());
  // A new room on the same client keeps the listener: its sessions resume.
  const client = link?.client;
  const roomIdRef = useRef(link?.roomId ?? '');
  roomIdRef.current = link?.roomId ?? '';

  const begin = useCallback(
    (id: string, peer: PeerId, run: Omit<Running, 'peer' | 'startedAt'>) =>
      running.current.set(id, {
        ...run,
        // Looked up now: the peer may have left by the time it ends.
        peer: optionsRef.current.peerOf?.(peer),
        startedAt: Date.now(),
      }),
    [],
  );

  /** Logs a transfer once, when it ends: locally, then to the hooks. */
  const log = useCallback((id: string, outcome: TransferOutcome) => {
    const run = running.current.get(id);
    running.current.delete(id);
    if (!run?.peer) return;
    const result = historyOutcome(outcome);
    const entry: TransferEntry = {
      kind: 'transfer',
      id,
      at: Date.now(),
      startedAt: run.startedAt,
      deviceUuid: run.peer.deviceUuid,
      label: run.peer.label,
      platform: run.peer.platform,
      direction: run.direction,
      outcome: result,
      totalBytes: run.totalBytes,
      ...(run.connectionPath && { connectionPath: run.connectionPath }),
      files: run.files.map((f, i) => ({
        name: f.name,
        sizeBytes: f.size,
        mimeType: f.mime,
        // Only a completed transfer's files were checked whole.
        ...(result === 'completed' && run.sha256?.[i]
          ? { sha256: run.sha256[i] }
          : {}),
      })),
    };
    const { storage, hooks } = optionsRef.current;
    if (storage) addHistory(storage, entry);
    hooks?.onHistory?.(entry);
  }, []);

  const update = useCallback(
    (id: string, change: Partial<TransferView>) =>
      setTransfers(list =>
        list.map(t => (t.id === id ? { ...t, ...change } : t)),
      ),
    [],
  );

  /** `id` is read when an event fires: a sender only learns it afterwards. */
  const events = useCallback(
    (id: () => string, peer: PeerId, status: TransferView['status']) => ({
      onProgress: ({ percent, speed }: { percent: number; speed: number }) =>
        update(id(), { status, percent, speed }),
      onInterrupted: () => update(id(), { status: 'interrupted' }),
      onConnectionPath(path: ConnectionPath) {
        const run = running.current.get(id());
        if (
          run &&
          (path === 'relay' ||
            !run.connectionPath ||
            run.connectionPath === 'unknown')
        ) {
          run.connectionPath = path;
        }
      },
      onHashes(sha256: string[]) {
        const run = running.current.get(id());
        if (run) run.sha256 = sha256;
      },
      onEnd(outcome: TransferOutcome) {
        log(id(), outcome);
        cancels.current.delete(id());
        resumes.current.delete(id());
        update(id(), {
          status: outcome,
          ...(outcome === 'done' ? { percent: 100 } : {}),
        });
        if (outcome === 'done') optionsRef.current.onDone?.(peer);
      },
    }),
    [update, log],
  );

  useEffect(() => {
    if (!client) return;
    const deps = {
      client,
      roomId: roomIdRef.current, // unused: each offer carries its room
      createPeer,
      iceServers: optionsRef.current.iceServers,
      peerOf: (id: PeerId) => optionsRef.current.peerOf?.(id),
    };
    return onIncomingTransfer(deps, transfer => {
      const { offer, from } = transfer;
      const { storage, peerOf } = optionsRef.current;
      const sender = peerOf?.(from);
      // UC-9: we removed it (maybe while it was offline). It still thinks we
      // trust it, so tell it to drop us too; its next send needs a PIN.
      if (
        storage &&
        !(sender && isTrusted(loadTrusted(storage), sender.deviceUuid))
      ) {
        transfer.decline();
        client.forgetPairing({ peer: from }).catch(() => {});
        return;
      }
      incoming.current.set(offer.offerId, transfer);
      begin(offer.offerId, from, {
        direction: 'received',
        files: offer.files,
        totalBytes: offer.totalBytes,
      });
      setTransfers(list => [
        {
          id: offer.offerId,
          peer: from,
          peerLabel: sender?.label,
          direction: 'in',
          files: offer.files,
          totalBytes: offer.totalBytes,
          status: 'offered',
          percent: 0,
          speed: 0,
          expiresAt: offer.expiresAt,
        },
        ...list,
      ]);
    });
  }, [client, createPeer, begin]);

  /** Offers `files` to `to`. Returns an error message if it can't start. */
  const send = useCallback(
    (to: PeerId, files: OutgoingFile[]): string | undefined => {
      // A file may have made a temp copy to send (Android content://); drop
      // it when this transfer ends, or if it cannot start at all.
      const dropCopies = () => files.forEach(f => f.cleanup?.());
      if (!link) {
        dropCopies();
        return 'Not connected yet';
      }
      // Events only fire after sendFiles returns, so `id` is set by then.
      let id = '';
      let started: ReturnType<typeof sendFiles>;
      try {
        const base = events(() => id, to, 'sending');
        started = sendFiles(
          {
            ...link,
            createPeer,
            iceServers: optionsRef.current.iceServers,
            peerOf: id => optionsRef.current.peerOf?.(id),
            paceSend: optionsRef.current.paceSend,
          },
          to,
          files,
          {
            ...base,
            onEnd(outcome) {
              base.onEnd(outcome);
              dropCopies();
            },
          },
        );
      } catch (e) {
        dropCopies();
        return (e as Error).message;
      }
      const { offer, cancel, resume } = started;
      id = offer.offerId;
      begin(id, to, {
        direction: 'sent',
        files: offer.files,
        totalBytes: offer.totalBytes,
      });
      cancels.current.set(offer.offerId, cancel);
      resumes.current.set(offer.offerId, resume);
      setTransfers(list => [
        {
          id: offer.offerId,
          peer: to,
          peerLabel: optionsRef.current.peerOf?.(to)?.label,
          direction: 'out',
          files: offer.files,
          totalBytes: offer.totalBytes,
          status: 'waiting',
          percent: 0,
          speed: 0,
          expiresAt: offer.expiresAt,
        },
        ...list,
      ]);
      return undefined;
    },
    [link, createPeer, events, begin],
  );

  const accept = useCallback(
    (id: string) => {
      const transfer = incoming.current.get(id);
      if (!transfer) return;
      incoming.current.delete(id);
      update(id, { status: 'receiving' });
      const options = optionsRef.current;
      const base = {
        ...events(() => id, transfer.from, 'receiving'),
        paceReceive: options.paceReceive,
      };
      const { cancel } = transfer.accept(
        'open' in options
          ? {
              ...base,
              open: file =>
                options.open(file, transfer.from, transfer.offer.offerId),
            }
          : {
              ...base,
              onFile: (file, data) => options.onFile(file, data, transfer.from),
            },
      );
      cancels.current.set(id, cancel);
    },
    [events, update],
  );

  const decline = useCallback(
    (id: string) => {
      incoming.current.get(id)?.decline();
      incoming.current.delete(id);
      update(id, { status: 'declined' });
      log(id, 'declined');
    },
    [update, log],
  );

  // An offer nobody answered expires on its own: the sheet's countdown
  // reaches 0 and the transfer leaves as `expired`, like on the sender.
  useEffect(() => {
    if (!transfers.some(t => t.status === 'offered')) return;
    const timer = setInterval(() => {
      for (const t of transfers)
        if (t.status === 'offered' && t.expiresAt && Date.now() > t.expiresAt) {
          incoming.current.delete(t.id);
          log(t.id, 'expired');
          update(t.id, { status: 'expired' });
        }
    }, 1000);
    return () => clearInterval(timer);
  }, [transfers, log, update]);

  const cancel = useCallback((id: string) => cancels.current.get(id)?.(), []);
  /** An interrupted send: try now instead of waiting for the next retry. */
  const resume = useCallback((id: string) => resumes.current.get(id)?.(), []);

  /** Removes a finished transfer from the list. */
  const dismiss = useCallback(
    (id: string) => setTransfers(list => list.filter(t => t.id !== id)),
    [],
  );

  return { transfers, send, accept, decline, cancel, resume, dismiss };
}
