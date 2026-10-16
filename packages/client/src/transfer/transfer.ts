/**
 * The transfer engine on one data channel (DESIGN §2.1–2.4, CO-7/8/9). The
 * sender streams chunks with back-pressure and then `done`; the receiver
 * stores them by index, measures progress, and on `done` checks sizes and
 * SHA-256s, reassembles and answers `done` (or `error`). Either side may
 * `cancel`.
 *
 * Callers feed every channel message to `receive` (the Peer's onData).
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { TransferOffer } from '@webdrop/shared';
import type { Peer } from '../peer';
import {
  CHUNK_SIZE,
  chunksOf,
  decodeFrame,
  encodeFrame,
  type Frame,
  type TransferError,
} from './chunker';

export const HIGH_WATER = 1_048_576;
export const LOW_WATER = 262_144;
export const SAMPLE_MS = 250;
export const ALPHA = 0.3;

export type Channel = Pick<Peer, 'send' | 'bufferedAmount' | 'drained'>;
/** `declined` and `expired` come from the controller, not the channel. */
export type TransferOutcome =
  | 'done'
  | 'cancelled'
  | 'declined'
  | 'expired'
  | TransferError;
export type OfferedFile = TransferOffer['files'][number];

export interface Progress {
  percent: number;
  /** Bytes per second, EWMA-smoothed. */
  speed: number;
  /** Infinity until there is a speed. */
  secondsLeft: number;
}

export interface TransferEvents {
  onProgress?(progress: Progress): void;
  /**
   * Each file's SHA-256 (hex, offer order), once the whole transfer is in:
   * the sender's before its `done`, the receiver's after they matched.
   * Never called for a transfer that doesn't complete.
   */
  onHashes?(sha256: string[]): void;
  /** Called once; nothing happens on this transfer after it. */
  onEnd(outcome: TransferOutcome): void;
}

export interface Transfer {
  receive(data: ArrayBuffer): void;
  /** Tells the other side and drops partial data; a no-op once ended. */
  cancel(): void;
}

function endpoint(channel: Channel, events: TransferEvents) {
  let ended = false;
  return {
    get ended() {
      return ended;
    },
    post: (frame: Frame) => channel.send(encodeFrame(frame)),
    end(outcome: TransferOutcome) {
      if (ended) return;
      ended = true;
      events.onEnd(outcome);
    },
    cancel() {
      if (ended) return;
      try {
        channel.send(encodeFrame({ kind: 'cancel' }));
      } catch {
        // Channel already gone; the other side sees it close.
      }
      this.end('cancelled');
    },
  };
}

export function createSender(
  channel: Channel,
  files: { fileId: string; data: ArrayBuffer }[],
  events: TransferEvents,
): Transfer & { start(): Promise<void> } {
  const self = endpoint(channel, events);
  return {
    async start() {
      try {
        const digests: string[] = [];
        for (const { fileId, data } of files) {
          // Hashed while streaming: ~3 MB/s without a JIT (Hermes), so
          // hashing up front would freeze the app before the first chunk.
          const hash = sha256.create();
          for (const chunk of chunksOf(fileId, data)) {
            if (self.ended) return;
            if (channel.bufferedAmount > HIGH_WATER) await channel.drained();
            if (self.ended) return;
            hash.update(new Uint8Array(chunk.data));
            self.post(chunk);
          }
          digests.push(bytesToHex(hash.digest()));
        }
        if (self.ended) return;
        events.onHashes?.(digests);
        self.post({ kind: 'done', sha256: digests });
      } catch {
        self.end('CHANNEL_LOST');
      }
    },
    receive(data) {
      if (self.ended) return;
      const frame = decodeFrame(data);
      if (frame?.kind === 'progress') {
        const { percent, speed, secondsLeft } = frame;
        events.onProgress?.({ percent, speed, secondsLeft });
      } else if (frame?.kind === 'done') self.end('done');
      else if (frame?.kind === 'cancel') self.end('cancelled');
      else if (frame?.kind === 'error') self.end(frame.code);
    },
    cancel: () => self.cancel(),
  };
}

export function createReceiver(
  channel: Channel,
  offer: TransferOffer,
  events: TransferEvents & {
    /** CO-8: the only place a file is handed over to be saved. */
    onFile(file: OfferedFile, data: ArrayBuffer): void;
  },
): Transfer {
  const self = endpoint(channel, {
    onEnd(outcome) {
      parts.clear();
      events.onEnd(outcome);
    },
  });
  // Hashed as chunks arrive, in order (the channel and relay are ordered);
  // out of order would only ever fail the check, never pass a bad file.
  const parts = new Map(
    offer.files.map(file => [
      file.fileId,
      { file, chunks: [] as ArrayBuffer[], hash: sha256.create() },
    ]),
  );
  let received = 0;
  let samples = 0;
  let speed = 0;
  let prevBytes = 0;
  let prevT = 0;

  // DESIGN §2.2: the first sample is the baseline, v̂₁ = v₁, then EWMA.
  function sample(now: number) {
    const v = (received - prevBytes) / ((now - prevT) / 1000);
    speed =
      samples === 0 ? 0 : samples === 1 ? v : ALPHA * v + (1 - ALPHA) * speed;
    samples++;
    prevBytes = received;
    prevT = now;
    const progress = {
      percent: (100 * received) / offer.totalBytes,
      speed,
      secondsLeft: speed > 0 ? (offer.totalBytes - received) / speed : Infinity,
    };
    self.post({ kind: 'progress', ...progress });
    events.onProgress?.(progress);
  }

  function finish(digests: string[]) {
    const files: [OfferedFile, ArrayBuffer][] = [];
    for (const [i, { file, chunks, hash }] of [...parts.values()].entries()) {
      const count = chunks.filter(Boolean).length;
      const size = chunks.reduce((sum, c) => sum + c.byteLength, 0);
      if (
        count !== Math.ceil(file.size / CHUNK_SIZE) ||
        size !== file.size ||
        bytesToHex(hash.digest()) !== digests[i]
      ) {
        self.end('HASH_MISMATCH');
        return self.post({ kind: 'error', code: 'HASH_MISMATCH' });
      }
      const out = new Uint8Array(size);
      chunks.reduce(
        (at, c) => (out.set(new Uint8Array(c), at), at + c.byteLength),
        0,
      );
      files.push([file, out.buffer]);
    }
    events.onHashes?.(digests);
    for (const [file, data] of files) events.onFile(file, data);
    // End first: the sender closes the channel as soon as it reads `done`.
    self.end('done');
    self.post({ kind: 'done', sha256: [] });
  }

  return {
    receive(data) {
      if (self.ended) return;
      const frame = decodeFrame(data);
      if (frame?.kind === 'chunk') {
        const entry = parts.get(frame.fileId);
        if (
          !entry ||
          entry.chunks[frame.index] ||
          frame.index >= Math.ceil(entry.file.size / CHUNK_SIZE) ||
          frame.data.byteLength > CHUNK_SIZE
        ) {
          return; // a repeat, or not in the offer (CO-7)
        }
        entry.chunks[frame.index] = frame.data;
        entry.hash.update(new Uint8Array(frame.data));
        received += frame.data.byteLength;
        const now = Date.now();
        if (samples === 0 || now - prevT >= SAMPLE_MS) sample(now);
      } else if (frame?.kind === 'done') finish(frame.sha256);
      else if (frame?.kind === 'cancel') self.end('cancelled');
    },
    cancel: () => self.cancel(),
  };
}
