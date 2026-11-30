/**
 * The transfer engine on one data channel (DESIGN §2.1–2.4, CO-7/8/9). The
 * sender streams chunks with back-pressure and then `done`; the receiver
 * stores them by index, measures progress, and on `done` checks sizes and
 * SHA-256s, reassembles and answers `done` (or `error`). Either side may
 * `cancel`.
 *
 * A lost channel doesn't end either side: on a new channel the receiver
 * says where it is (`resume`) and the sender carries on from there.
 *
 * Callers feed every channel message to `receive` (the Peer's onData).
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { TransferOffer } from '@webdrop/shared';
import { uuidV4 } from '../device';
import type { ConnectionPath, Peer } from '../peer';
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
/** Bound the data queued ahead of a native receiver's JavaScript. */
const NATIVE_RECEIVE_WINDOW = 2 * 1024 * 1024;
export const SAMPLE_MS = 250;
export const ALPHA = 0.3;
/** A resume restarts at a hash checkpoint: every 1 MB, so ≤ 15 chunks repeat. */
export const CHECKPOINT_CHUNKS = 16;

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
  onConnectionPath?(path: ConnectionPath): void;
  onProgress?(progress: Progress): void;
  /**
   * Each file's SHA-256 (hex, offer order), once the whole transfer is in:
   * the sender's before its `done`, the receiver's after they matched.
   * Never called for a transfer that doesn't complete.
   */
  onHashes?(sha256: string[]): void;
  /**
   * The channel was lost; both sides keep what they have until it resumes
   * or ends (controller only).
   */
  onInterrupted?(): void;
  /** Called once; nothing happens on this transfer after it. */
  onEnd(outcome: TransferOutcome): void;
}

export interface ReceiverEvents extends TransferEvents {
  /** Ask the sender to limit the bytes queued ahead of the receiver. */
  paceReceive?: boolean;
  /**
   * A whole file's SHA-256 (hex) from native code. Given, the receiver skips
   * its per-chunk JS hash: @noble/hashes runs near 1 MB/s on Hermes.
   */
  sha256?(data: ArrayBuffer): Promise<string>;
  /** CO-8: the only place a file is handed over to be saved. */
  onFile(file: OfferedFile, data: ArrayBuffer): void;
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
  files: { fileId: string; data: ArrayBuffer; sha256?: string }[],
  events: TransferEvents,
): Transfer & { start(): Promise<void>; pause(): void } {
  const self = endpoint(channel, {
    onEnd(outcome) {
      pause();
      events.onEnd(outcome);
    },
  });
  const prehashed = files.length > 0 && files.every(f => Boolean(f.sha256));
  const digests: string[] = prehashed ? files.map(f => f.sha256!) : [];
  const offsets = [0];
  for (const file of files) {
    offsets.push(offsets[offsets.length - 1] + file.data.byteLength);
  }
  const totalBytes = offsets[files.length];
  // checkpoints[f][n]: file f's hash state before chunk n·CHECKPOINT_CHUNKS.
  const checkpoints: ReturnType<typeof sha256.create>[][] = prehashed
    ? []
    : files.map(() => []);
  let run = 0;
  let receiveWindow = Infinity;
  let acknowledged = 0;
  let onCredit: (() => void) | undefined;
  // The first receiver's: a later `resume` must carry it, so a socket that
  // only claims that device (deviceUuid) can't have the file re-sent to it.
  let token: string | undefined;

  function releaseCredit() {
    const ready = onCredit;
    onCredit = undefined;
    ready?.();
  }

  function pause() {
    run++;
    releaseCredit();
  }

  async function stream(file: number, chunk: number) {
    pause(); // a resume stops the loop of the channel before
    const mine = run;
    acknowledged = Math.min(
      offsets[file] + chunk * CHUNK_SIZE,
      offsets[file + 1] ?? totalBytes,
    );
    const stale = () => self.ended || run !== mine;
    try {
      for (let f = file; f < files.length; f++) {
        const { fileId, data } = files[f];
        const from =
          f === file
            ? prehashed
              ? chunk
              : chunk - (chunk % CHECKPOINT_CHUNKS)
            : 0;
        // Hashed while streaming unless prehashed: ~3 MB/s without a JIT (Hermes),
        // so hashing up front in JS would freeze the app before the first chunk.
        const hash = prehashed
          ? undefined
          : from
            ? checkpoints[f][from / CHECKPOINT_CHUNKS].clone()
            : sha256.create();
        for (const c of chunksOf(fileId, data, from)) {
          const end = offsets[f] + c.index * CHUNK_SIZE + c.data.byteLength;
          // WebRTC's buffer can be empty while decoded messages are still
          // queued on the native receiver. Progress reports its actual bytes.
          while (!stale() && end - acknowledged > receiveWindow) {
            await new Promise<void>(resolve => {
              onCredit = resolve;
            });
          }
          if (stale()) return;
          // A dead channel's drained() may never settle; a resume's new
          // loop takes over and this one just stays parked.
          if (channel.bufferedAmount > HIGH_WATER) await channel.drained();
          if (stale()) return;
          if (hash) {
            if (c.index % CHECKPOINT_CHUNKS === 0) {
              checkpoints[f][c.index / CHECKPOINT_CHUNKS] = hash.clone();
            }
            hash.update(new Uint8Array(c.data));
          }
          self.post(c);
        }
        if (hash) digests[f] = bytesToHex(hash.digest());
      }
      if (stale()) return;
      events.onHashes?.(digests);
      self.post({ kind: 'done', sha256: digests });
    } catch {
      // Channel gone: the controller interrupts or ends the transfer.
    }
  }

  /** Only a point already sent: the frame comes from the other device. */
  function canResume(file: number, chunk: number) {
    if (file > digests.length || file > files.length) return false;
    if (file === files.length) return chunk === 0;
    const total = Math.ceil(files[file].data.byteLength / CHUNK_SIZE);
    if (prehashed) return chunk <= total;
    const from = chunk - (chunk % CHECKPOINT_CHUNKS);
    return (
      chunk <= total && (!from || !!checkpoints[file][from / CHECKPOINT_CHUNKS])
    );
  }

  return {
    start: () => stream(0, 0),
    pause,
    receive(data) {
      if (self.ended) return;
      const frame = decodeFrame(data);
      if (frame?.kind === 'resume') {
        // Not the receiver we streamed to (a spoof, or it reloaded and lost
        // its chunks): end rather than sit on an open channel.
        if (token && frame.token !== token) return self.cancel();
        if (canResume(frame.file, frame.chunk)) {
          token = frame.token;
          void stream(frame.file, frame.chunk);
        }
      } else if (frame?.kind === 'progress') {
        const { percent, speed, secondsLeft } = frame;
        const processed = Math.round(percent / 100 * totalBytes);
        if (processed > acknowledged && processed <= totalBytes) {
          acknowledged = processed;
          releaseCredit();
        }
        events.onProgress?.({ percent, speed, secondsLeft });
      } else if (frame?.kind === 'paced-receive') {
        receiveWindow = NATIVE_RECEIVE_WINDOW;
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
  events: ReceiverEvents,
): Transfer & { resume(): void } {
  const self = endpoint(channel, {
    onEnd(outcome) {
      clearTimeout(pendingSample);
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
  const token = uuidV4(); // proves to the sender it's still us (resume)
  let received = 0;
  let samples = 0;
  let speed = 0;
  let prevBytes = 0;
  let prevT = 0;
  let pendingSample: ReturnType<typeof setTimeout> | undefined;
  let finishing = false; // a native hash is awaited once per `done`

  // DESIGN §2.2: the first sample is the baseline, v̂₁ = v₁, then EWMA.
  function sample(now: number) {
    clearTimeout(pendingSample);
    pendingSample = undefined;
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
    try {
      self.post({ kind: 'progress', ...progress });
    } catch {
      return; // The channel was lost before a deferred report went out.
    }
    events.onProgress?.(progress);
  }

  async function finish(digests: string[]) {
    if (finishing) return;
    finishing = true;
    const files: [OfferedFile, ArrayBuffer][] = [];
    for (const [i, { file, chunks, hash }] of [...parts.values()].entries()) {
      const count = chunks.filter(Boolean).length;
      const size = chunks.reduce((sum, c) => sum + c.byteLength, 0);
      const out = new Uint8Array(size);
      chunks.reduce(
        (at, c) => (out.set(new Uint8Array(c), at), at + c.byteLength),
        0,
      );
      // Awaited only with a native hash, so the JS path stays synchronous.
      const digest = events.sha256
        ? await events.sha256(out.buffer).catch(() => '')
        : bytesToHex(hash.digest());
      if (self.ended) return; // cancelled or lost while hashing
      if (
        count !== Math.ceil(file.size / CHUNK_SIZE) ||
        size !== file.size ||
        digest !== digests[i]
      ) {
        self.end('HASH_MISMATCH');
        return self.post({ kind: 'error', code: 'HASH_MISMATCH' });
      }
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
        if (!events.sha256) entry.hash.update(new Uint8Array(frame.data));
        received += frame.data.byteLength;
        const now = Date.now();
        if (samples === 0 || now - prevT >= SAMPLE_MS) sample(now);
        else if (pendingSample === undefined) {
          // Publish the last bytes of a burst even if the sender is waiting
          // for this report before it can send another chunk.
          pendingSample = setTimeout(
            () => sample(Date.now()),
            SAMPLE_MS - (now - prevT),
          );
        }
      } else if (frame?.kind === 'done') void finish(frame.sha256);
      else if (frame?.kind === 'cancel') self.end('cancelled');
    },
    /** On a new channel: tells the sender the first chunk still missing. */
    resume() {
      if (self.ended) return;
      const entries = [...parts.values()];
      const total = (e: (typeof entries)[number]) =>
        Math.ceil(e.file.size / CHUNK_SIZE);
      // The channel is ordered, so each file's chunks are in from 0 up.
      const file = entries.findIndex(e => e.chunks.length < total(e));
      clearTimeout(pendingSample);
      pendingSample = undefined;
      samples = 0; // the gap isn't a speed sample
      try {
        if (events.paceReceive) self.post({ kind: 'paced-receive' });
        self.post(
          file < 0
            ? { kind: 'resume', file: entries.length, chunk: 0, token }
            : {
                kind: 'resume',
                file,
                chunk: entries[file].chunks.length,
                token,
              },
        );
      } catch {
        // Closed again already; the channel's close interrupts it.
      }
    },
    cancel: () => self.cancel(),
  };
}
