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
  decodeFrame,
  encodeFrame,
  type Frame,
  type TransferError,
} from './chunker';

export const HIGH_WATER = 1_048_576;
export const LOW_WATER = 262_144;
/** Bound the data queued ahead of a phone's receiving JavaScript. */
const PACED_WINDOW = 2 * 1024 * 1024;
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

/**
 * A file to send: in memory (`data`), or read a block at a time as it is
 * sent (`read`), so a large file never has to fit in memory.
 */
export type SourceFile = {
  /** Its SHA-256 (hex) from native code: no JS hashing while sending. */
  sha256?: string;
  /**
   * Drops anything `sendable` made to send this file (Android keeps one
   * cache copy of a content:// file). Called once the transfer ends, or if
   * it cannot start.
   */
  cleanup?(): void;
} & (
  | { data: ArrayBuffer }
  | { size: number; read(start: number, end: number): Promise<ArrayBuffer> }
);

export const sizeOf = (f: SourceFile) =>
  'data' in f ? f.data.byteLength : f.size;

/**
 * Where a received file streams to, so it never has to fit in memory.
 * Nothing reaches the user before `save` (CO-8).
 */
export interface FileSink {
  /** Called in order, one at a time. */
  write(data: ArrayBuffer): Promise<void>;
  /** The written bytes' SHA-256 (hex) by native code; omit to hash in JS. */
  sha256?(): Promise<string>;
  /** Checked whole: hand it to the user. */
  save(): Promise<void>;
  /** Not saved (cancelled, lost, bad hash): drop what was written. */
  discard(): void;
}

export type ReceiverEvents = TransferEvents & {
  /** A phone: ask the sender to bound what it queues ahead of us. */
  paceReceive?: boolean;
} & (
    | {
        /** CO-8: the only place a file is handed over, whole, in memory. */
        onFile(file: OfferedFile, data: ArrayBuffer): void;
      }
    | { open(file: OfferedFile): FileSink }
  );

export interface Transfer {
  receive(data: ArrayBuffer): void;
  /** Tells the other side and drops partial data; a no-op once ended. */
  cancel(): void;
}

// Fixed allowlists: a code or name may hold a path, a PIN or a token.
const SAFE_CODES = new Set([
  'EACCES',
  'EAGAIN',
  'EBADF',
  'EBUSY',
  'ECANCELED',
  'ECONNRESET',
  'EDQUOT',
  'EEXIST',
  'EFAULT',
  'EFBIG',
  'EINTR',
  'EINVAL',
  'EIO',
  'EISDIR',
  'ELOOP',
  'EMFILE',
  'ENAMETOOLONG',
  'ENFILE',
  'ENODEV',
  'ENOENT',
  'ENOMEM',
  'ENOSPC',
  'ENOTDIR',
  'ENOTSUP',
  'EOPNOTSUPP',
  'EPERM',
  'EPIPE',
  'ERANGE',
  'EROFS',
  'ESTALE',
  'ETIMEDOUT',
  'EXDEV',
  'EUNSPECIFIED',
  'ERNFS0',
]);
// iOS react-native-fs reject:withError: formats E<DOMAIN_UPPERCASE><numericCode>.
const SAFE_NATIVE_CODE =
  /^E(?:NSCOCOA|NSPOSIX|NSOSSTATUS)ERRORDOMAIN-?\d{1,5}$/;
const SAFE_NAMES = new Set([
  'AbortError',
  'ConstraintError',
  'DataError',
  'DOMException',
  'Error',
  'EvalError',
  'InvalidModificationError',
  'InvalidStateError',
  'NetworkError',
  'NotAllowedError',
  'NotFoundError',
  'NotReadableError',
  'NotSupportedError',
  'OperationError',
  'QuotaExceededError',
  'RangeError',
  'ReadOnlyError',
  'ReferenceError',
  'SecurityError',
  'SyntaxError',
  'TimeoutError',
  'TransactionInactiveError',
  'TypeError',
  'UnknownError',
  'URIError',
]);

/** An error's code or name, if allowlisted: never its message. Never throws. */
function errCode(err: unknown): string {
  try {
    if (err && typeof err === 'object') {
      const { code } = err as { code?: unknown };
      if (
        typeof code === 'string' &&
        (SAFE_CODES.has(code) || SAFE_NATIVE_CODE.test(code))
      ) {
        return code;
      }
      const { name } = err as { name?: unknown };
      if (typeof name === 'string' && SAFE_NAMES.has(name)) return name;
    }
    return 'unknown';
  } catch {
    return 'unknown'; // a throwing getter
  }
}

function endpoint(channel: Channel, events: TransferEvents) {
  let ended = false;
  let cancelling = false; // ours: the cancel frame must reach the other side
  return {
    get ended() {
      return ended;
    },
    get cancelling() {
      return cancelling;
    },
    post: (frame: Frame) => channel.send(encodeFrame(frame)),
    end(outcome: TransferOutcome) {
      if (ended) return;
      ended = true;
      events.onEnd(outcome);
    },
    cancel() {
      if (ended) return;
      cancelling = true;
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
  files: ({ fileId: string } & SourceFile)[],
  events: TransferEvents,
  /** A phone's native send buffer under-reports: bound what runs ahead of the receiver ourselves. */
  paceSend = false,
): Transfer & {
  start(): Promise<void>;
  /**
   * Stops the running loop; a stale read in it can't end the transfer. The
   * next channel's `done` counts only after its `resume` (our token).
   */
  pause(): void;
  /** A receiver's token is pinned: a resume can only go back to it. */
  readonly pinned: boolean;
  /** This channel verified its receiver via a matching `resume` frame. */
  readonly verified: boolean;
  readonly cancelling: boolean;
} {
  const self = endpoint(channel, {
    onEnd(outcome) {
      stopLoop();
      events.onEnd(outcome);
    },
  });
  const prehashed = files.length > 0 && files.every(f => f.sha256);
  const digests: string[] = prehashed ? files.map(f => f.sha256!) : [];
  const offsets = [0];
  for (const f of files) offsets.push(offsets[offsets.length - 1] + sizeOf(f));
  const totalBytes = offsets[files.length];
  // checkpoints[f][n]: file f's hash state before chunk n·CHECKPOINT_CHUNKS.
  const checkpoints: ReturnType<typeof sha256.create>[][] = files.map(() => []);
  let run = 0;
  let window = paceSend ? PACED_WINDOW : Infinity; // bytes ahead of the receiver; bounded if it paces
  let acknowledged = 0;
  let onCredit: (() => void) | undefined;
  // The first receiver's: a later `resume` must carry it, so a socket that
  // only claims that device (deviceUuid) can't have the file re-sent to it.
  let token: string | undefined;
  let sentDone = false;
  let maxSent = 0; // bytes posted: the furthest a resume may point
  // This channel's receiver sent its resume (token), so its `done` is its own.
  let verified = false;

  function stopLoop() {
    run++; // stops the running loop, even one parked waiting for credit
    const ready = onCredit;
    onCredit = undefined;
    ready?.();
  }
  function pause() {
    stopLoop();
    verified = false;
  }

  async function stream(file: number, chunk: number) {
    stopLoop(); // a resume stops the loop of the channel before
    const mine = run;
    const stale = () => self.ended || run !== mine;
    acknowledged = Math.min(
      offsets[file] + chunk * CHUNK_SIZE,
      offsets[file + 1] ?? totalBytes,
    );
    try {
      for (let f = file; f < files.length; f++) {
        const source = files[f];
        const size = sizeOf(source);
        const totalChunks = Math.ceil(size / CHUNK_SIZE);
        const from =
          f !== file
            ? 0
            : prehashed
            ? chunk
            : chunk - (chunk % CHECKPOINT_CHUNKS);
        // Hashed while streaming (unless given): ~1 MB/s without a JIT
        // (Hermes), so hashing up front would freeze the app.
        const hash = prehashed
          ? undefined
          : from
          ? checkpoints[f][from / CHECKPOINT_CHUNKS].clone()
          : sha256.create();
        let block = new ArrayBuffer(0);
        let blockStart = 0;
        for (let index = from; index < totalChunks; index++) {
          const at = index * CHUNK_SIZE;
          if (at >= blockStart + block.byteLength) {
            // One checkpoint's worth at a time, read only as it is sent.
            const end = Math.min(
              size,
              (Math.floor(index / CHECKPOINT_CHUNKS) + 1) *
                CHECKPOINT_CHUNKS *
                CHUNK_SIZE,
            );
            try {
              block =
                'data' in source
                  ? source.data.slice(at, end)
                  : await source.read(at, end);
            } catch (err) {
              console.warn('transfer: source read failed', {
                at,
                end,
                code: errCode(err),
              });
              block = new ArrayBuffer(0);
            }
            if (stale()) return;
            // Gone or changed since it was offered: nothing good can follow.
            if (block.byteLength !== end - at) {
              console.warn('transfer: short source read', {
                at,
                end,
                got: block.byteLength,
                expected: end - at,
              });
              return self.cancel();
            }
            blockStart = at;
          }
          const data = block.slice(
            at - blockStart,
            at - blockStart + CHUNK_SIZE,
          );
          const sent = offsets[f] + at + data.byteLength;
          while (!stale() && sent - acknowledged > window) {
            await new Promise<void>(resolve => (onCredit = resolve));
          }
          if (stale()) return;
          // A dead channel's drained() may never settle; a resume's new
          // loop takes over and this one just stays parked.
          if (channel.bufferedAmount > HIGH_WATER) await channel.drained();
          if (stale()) return;
          if (hash) {
            if (index % CHECKPOINT_CHUNKS === 0) {
              checkpoints[f][index / CHECKPOINT_CHUNKS] = hash.clone();
            }
            hash.update(new Uint8Array(data));
          }
          self.post({
            kind: 'chunk',
            fileId: source.fileId,
            index,
            totalChunks,
            data,
          });
          maxSent = Math.max(maxSent, sent);
        }
        if (hash) digests[f] = bytesToHex(hash.digest());
      }
      if (stale()) return;
      events.onHashes?.(digests);
      const wasSentDone = sentDone;
      sentDone = true; // first: a channel may deliver the reply within post
      try {
        self.post({ kind: 'done', sha256: digests });
      } catch (err) {
        sentDone = wasSentDone;
        throw err;
      }
    } catch {
      // Channel gone: the controller interrupts or ends the transfer.
    }
  }

  /** Only a point already sent: the frame comes from the other device. */
  function canResume(file: number, chunk: number) {
    if (file > files.length) return false;
    const pos =
      file === files.length
        ? totalBytes
        : Math.min(offsets[file] + chunk * CHUNK_SIZE, offsets[file + 1]);
    if (pos > maxSent) return false;
    if (!prehashed && file > digests.length) {
      // Only empty files unhashed before it (the receiver skips them):
      // the stream starts at the first of those, so each gets its digest.
      return (
        chunk === 0 &&
        files.slice(digests.length, file).every(f => sizeOf(f) === 0)
      );
    }
    if (file === files.length) return chunk === 0;
    const total = Math.ceil(sizeOf(files[file]) / CHUNK_SIZE);
    if (prehashed) return chunk <= total;
    const from = chunk - (chunk % CHECKPOINT_CHUNKS);
    return (
      chunk <= total && (!from || !!checkpoints[file][from / CHECKPOINT_CHUNKS])
    );
  }

  return {
    start: () => stream(0, 0),
    receive(data) {
      if (self.ended) return;
      const frame = decodeFrame(data);
      if (frame?.kind === 'resume') {
        // Not the receiver we streamed to (a spoof, or it reloaded and lost
        // its chunks): end rather than sit on an open channel.
        if (token && frame.token !== token) {
          console.warn('transfer: resume token mismatch');
          return self.cancel();
        }
        if (canResume(frame.file, frame.chunk)) {
          token = frame.token;
          verified = true;
          void stream(
            prehashed ? frame.file : Math.min(frame.file, digests.length),
            frame.chunk,
          );
        }
      } else if (frame?.kind === 'progress') {
        const { percent, speed, secondsLeft } = frame;
        // The receiver's progress counts bytes it has taken in: credit.
        const taken = Math.round((percent / 100) * totalBytes);
        if (taken > acknowledged && taken <= totalBytes) {
          acknowledged = taken;
          const ready = onCredit;
          onCredit = undefined;
          ready?.();
        }
        events.onProgress?.({ percent, speed, secondsLeft });
      } else if (frame?.kind === 'paced-receive') window = PACED_WINDOW;
      else if (frame?.kind === 'done') {
        // Only after ours, and on a re-offer only from the receiver itself.
        if (sentDone && (!token || verified)) self.end('done');
      } else if (frame?.kind === 'cancel') {
        console.warn('transfer: remote cancel');
        self.end('cancelled');
      } else if (frame?.kind === 'error') self.end(frame.code);
    },
    cancel: () => self.cancel(),
    pause,
    get pinned() {
      return !!token;
    },
    get verified() {
      return verified;
    },
    get cancelling() {
      return self.cancelling;
    },
  };
}

export function createReceiver(
  channel: Channel,
  offer: TransferOffer,
  events: ReceiverEvents,
): Transfer & {
  resume(): void;
  /** Drops what isn't saved; for an end the engine doesn't see (once). */
  stop(): void;
  /** Proves it's us to the sender on a later channel (`resume`). */
  readonly token: string;
  readonly cancelling: boolean;
} {
  let saved = false;
  let stopped = false; // ended, or stopped by the controller: no more work
  let discarded = false;
  let sinkBusy = 0; // sink calls in flight: discard only once they settle
  const self = endpoint(channel, {
    onEnd(outcome) {
      stop();
      events.onEnd(outcome);
    },
  });
  function discardOnce() {
    if (discarded || saved || sinkBusy > 0) return;
    discarded = true;
    for (const e of entries) e.sink?.discard();
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(pendingSample);
    pendingSample = undefined;
    discardOnce();
  }
  async function withSink<T>(run: () => Promise<T>): Promise<T> {
    sinkBusy++;
    try {
      return await run();
    } finally {
      sinkBusy--;
      if (stopped) discardOnce();
    }
  }
  const open = 'open' in events ? events.open : undefined;
  // Each file's chunks arrive in order (the channel and relay are ordered):
  // the next one expected is `count`. Streamed to a sink, or kept in memory.
  const entries = offer.files.map(file => {
    const sink = open?.(file);
    return {
      file,
      count: 0,
      bytes: 0,
      chunks: [] as ArrayBuffer[],
      sink,
      // Hashed in JS unless the sink hashes natively (Hermes: ~1 MB/s).
      hash: sink?.sha256 ? undefined : sha256.create(),
    };
  });
  const byId = new Map(entries.map(e => [e.file.fileId, e]));
  const totalOf = (e: (typeof entries)[number]) =>
    Math.ceil(e.file.size / CHUNK_SIZE);
  // Sink writes, one at a time; undefined while receiving in memory.
  let writing: Promise<void> | undefined;
  let finishing = false;
  const token = uuidV4(); // proves to the sender it's still us (resume)
  let received = 0; // taken in: written to the sink, or kept
  let samples = 0;
  let speed = 0;
  let prevBytes = 0;
  let prevT = 0;
  let pendingSample: ReturnType<typeof setTimeout> | undefined;

  // DESIGN §2.2: the first sample is the baseline, v̂₁ = v₁, then EWMA.
  function sample(now: number) {
    if (stopped) return;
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
      return; // the channel went before a deferred report
    }
    events.onProgress?.(progress);
  }

  function took(bytes: number) {
    if (stopped) return;
    received += bytes;
    const now = Date.now();
    if (samples === 0 || now - prevT >= SAMPLE_MS) sample(now);
    else if (pendingSample === undefined) {
      // Report the tail of a burst too: a pacing sender waits on it.
      pendingSample = setTimeout(
        () => sample(Date.now()),
        SAMPLE_MS - (now - prevT),
      );
    }
  }

  function fail(code: 'HASH_MISMATCH') {
    self.end(code);
    try {
      self.post({ kind: 'error', code });
    } catch {
      // Channel gone; the other side ends on its own.
    }
  }

  async function finish(digests: string[]) {
    if (finishing || stopped) return;
    finishing = true;
    // Awaits only when streaming: in memory, this all runs synchronously.
    if (writing) await writing.catch(() => {});
    if (stopped) return;
    for (const [i, e] of entries.entries()) {
      const whole = e.count === totalOf(e) && e.bytes === e.file.size;
      const digest = !whole
        ? ''
        : e.hash
        ? bytesToHex(e.hash.digest())
        : await withSink(() => e.sink!.sha256!()).catch(() => '');
      if (stopped) return; // cancelled or lost meanwhile
      if (digest !== digests[i]) return fail('HASH_MISMATCH');
    }
    events.onHashes?.(digests);
    for (const e of entries) {
      if (stopped) return; // cancelled from onHashes or onFile
      if (e.sink) {
        try {
          await withSink(() => e.sink!.save());
        } catch (err) {
          console.warn('transfer: sink save failed', { code: errCode(err) });
          if (!stopped) self.cancel(); // couldn't save: nothing kept
          return;
        }
      } else if ('onFile' in events) {
        const out = new Uint8Array(e.bytes);
        e.chunks.reduce(
          (at, c) => (out.set(new Uint8Array(c), at), at + c.byteLength),
          0,
        );
        e.chunks = [];
        events.onFile(e.file, out.buffer);
      }
    }
    if (stopped) return;
    saved = true;
    // End first: the sender closes the channel as soon as it reads `done`.
    self.end('done');
    try {
      self.post({ kind: 'done', sha256: [] });
    } catch {
      // Channel gone: the sender's re-offer is answered `done` (controller).
    }
  }

  return {
    receive(data) {
      if (stopped) return;
      const frame = decodeFrame(data);
      if (frame?.kind === 'chunk') {
        const e = byId.get(frame.fileId);
        if (
          finishing ||
          !e ||
          frame.index !== e.count ||
          frame.index >= totalOf(e) ||
          frame.data.byteLength > CHUNK_SIZE
        ) {
          return; // a repeat (after a resume), or not in the offer (CO-7)
        }
        e.count++;
        e.bytes += frame.data.byteLength;
        e.hash?.update(new Uint8Array(frame.data));
        const { sink } = e;
        if (!sink) {
          e.chunks.push(frame.data);
          return took(frame.data.byteLength);
        }
        const chunk = frame.data;
        writing = (writing ?? Promise.resolve())
          .then(() => (stopped ? undefined : withSink(() => sink.write(chunk))))
          .then(() => took(chunk.byteLength));
        // A failed write (disk full) loses the file: stop, don't send on.
        writing.catch(err => {
          if (stopped) return; // queued writes after it fail the same way
          console.warn('transfer: sink write failed', { code: errCode(err) });
          self.cancel();
        });
      } else if (frame?.kind === 'done') void finish(frame.sha256);
      else if (frame?.kind === 'cancel') {
        console.warn('transfer: remote cancel');
        self.end('cancelled');
      }
    },
    /** On a new channel: tells the sender the first chunk still missing. */
    resume() {
      if (stopped) return;
      const file = entries.findIndex(e => e.count < totalOf(e));
      clearTimeout(pendingSample);
      pendingSample = undefined;
      samples = 0; // the gap isn't a speed sample
      try {
        if (events.paceReceive) self.post({ kind: 'paced-receive' });
        self.post(
          file < 0
            ? { kind: 'resume', file: entries.length, chunk: 0, token }
            : { kind: 'resume', file, chunk: entries[file].count, token },
        );
      } catch {
        // Closed again already; the channel's close interrupts it.
      }
    },
    cancel: () => {
      if (!stopped) self.cancel();
    },
    stop,
    token,
    get cancelling() {
      return self.cancelling;
    },
  };
}
