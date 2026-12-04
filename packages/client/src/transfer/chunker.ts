/**
 * Data channel framing (DESIGN §2.1, CO-7). Every message is one ArrayBuffer
 * whose first byte is its kind:
 *
 *   chunk     0 | fileId (36 ASCII) | index u32 | totalChunks u32 | payload
 *   progress  1 | percent f64 | speed f64 | secondsLeft f64   (receiver → sender)
 *   done      2 | SHA-256 (32 bytes) per file, offer order   (sender: all sent; receiver: all saved, no digests)
 *   cancel    3
 *   error     4 | code u8
 *   resume    5 | file u32 | chunk u32 | token (36 ASCII)   (receiver → sender on
 *                 each channel: files before `file` are whole, `chunk` chunks of
 *                 that one are in; the token is the receiver's, the same every time)
 *   paced     6 (receiver → sender, before resume: keep ≤ 2 MB ahead of me)
 *
 * ArrayBuffer only (no TextEncoder/TextDecoder): the same code runs on Hermes.
 */
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';

export const CHUNK_SIZE = 65_536;

export const TRANSFER_ERRORS = ['HASH_MISMATCH', 'CHANNEL_LOST'] as const;
export type TransferError = (typeof TRANSFER_ERRORS)[number];

export interface ChunkFrame {
  kind: 'chunk';
  fileId: string;
  index: number;
  totalChunks: number;
  data: ArrayBuffer;
}

export type Frame =
  | ChunkFrame
  | { kind: 'progress'; percent: number; speed: number; secondsLeft: number }
  /** Lowercase hex digests; empty from the receiver. */
  | { kind: 'done'; sha256: string[] }
  | { kind: 'cancel' }
  | { kind: 'error'; code: TransferError }
  | { kind: 'resume'; file: number; chunk: number; token: string }
  | { kind: 'paced-receive' };

const KINDS = [
  'chunk',
  'progress',
  'done',
  'cancel',
  'error',
  'resume',
  'paced-receive',
] as const;
const ID_LENGTH = 36; // a UUID string
const CHUNK_HEADER = 1 + ID_LENGTH + 4 + 4;
const DIGEST_LENGTH = 32;
const RESUME_LENGTH = 1 + 4 + 4 + ID_LENGTH;

/** 0 chunks for an empty file: the offer already says it exists. */
export function* chunksOf(
  fileId: string,
  file: ArrayBuffer,
  from = 0,
): Generator<ChunkFrame> {
  const totalChunks = Math.ceil(file.byteLength / CHUNK_SIZE);
  for (let index = from; index < totalChunks; index++) {
    const start = index * CHUNK_SIZE;
    const data = file.slice(start, start + CHUNK_SIZE);
    yield { kind: 'chunk', fileId, index, totalChunks, data };
  }
}

export function encodeFrame(frame: Frame): ArrayBuffer {
  const kind = KINDS.indexOf(frame.kind);
  switch (frame.kind) {
    case 'chunk': {
      const out = new Uint8Array(CHUNK_HEADER + frame.data.byteLength);
      const view = new DataView(out.buffer);
      out[0] = kind;
      for (let i = 0; i < ID_LENGTH; i++) {
        out[1 + i] = frame.fileId.charCodeAt(i);
      }
      view.setUint32(1 + ID_LENGTH, frame.index);
      view.setUint32(1 + ID_LENGTH + 4, frame.totalChunks);
      out.set(new Uint8Array(frame.data), CHUNK_HEADER);
      return out.buffer;
    }
    case 'progress': {
      const view = new DataView(new ArrayBuffer(25));
      view.setUint8(0, kind);
      view.setFloat64(1, frame.percent);
      view.setFloat64(9, frame.speed);
      view.setFloat64(17, frame.secondsLeft);
      return view.buffer;
    }
    case 'done': {
      const out = new Uint8Array(1 + DIGEST_LENGTH * frame.sha256.length);
      out[0] = kind;
      frame.sha256.forEach((hex, i) =>
        out.set(hexToBytes(hex), 1 + i * DIGEST_LENGTH),
      );
      return out.buffer;
    }
    case 'error':
      return Uint8Array.of(kind, TRANSFER_ERRORS.indexOf(frame.code)).buffer;
    case 'resume': {
      const out = new Uint8Array(RESUME_LENGTH);
      const view = new DataView(out.buffer);
      out[0] = kind;
      view.setUint32(1, frame.file);
      view.setUint32(5, frame.chunk);
      for (let i = 0; i < ID_LENGTH; i++)
        out[9 + i] = frame.token.charCodeAt(i);
      return out.buffer;
    }
    default:
      return Uint8Array.of(kind).buffer;
  }
}

/** `undefined` for anything malformed: the bytes come from the other device. */
export function decodeFrame(buffer: ArrayBuffer): Frame | undefined {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  switch (KINDS[bytes[0]]) {
    case 'chunk':
      if (bytes.length < CHUNK_HEADER) return undefined;
      return {
        kind: 'chunk',
        fileId: String.fromCharCode(...bytes.subarray(1, 1 + ID_LENGTH)),
        index: view.getUint32(1 + ID_LENGTH),
        totalChunks: view.getUint32(1 + ID_LENGTH + 4),
        data: buffer.slice(CHUNK_HEADER),
      };
    case 'progress':
      if (bytes.length !== 25) return undefined;
      return {
        kind: 'progress',
        percent: view.getFloat64(1),
        speed: view.getFloat64(9),
        secondsLeft: view.getFloat64(17),
      };
    case 'done': {
      if ((bytes.length - 1) % DIGEST_LENGTH) return undefined;
      const sha256: string[] = [];
      for (let at = 1; at < bytes.length; at += DIGEST_LENGTH) {
        sha256.push(bytesToHex(bytes.subarray(at, at + DIGEST_LENGTH)));
      }
      return { kind: 'done', sha256 };
    }
    case 'cancel':
      return bytes.length === 1 ? { kind: 'cancel' } : undefined;
    case 'paced-receive':
      return bytes.length === 1 ? { kind: 'paced-receive' } : undefined;
    case 'error': {
      const code = TRANSFER_ERRORS[bytes[1]];
      return code && { kind: 'error', code };
    }
    case 'resume':
      if (bytes.length !== RESUME_LENGTH) return undefined;
      return {
        kind: 'resume',
        file: view.getUint32(1),
        chunk: view.getUint32(5),
        token: String.fromCharCode(...bytes.subarray(9)),
      };
    default:
      return undefined;
  }
}
