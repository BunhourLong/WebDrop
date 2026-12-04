import { describe, expect, it } from 'vitest';
import {
  CHUNK_SIZE,
  chunksOf,
  decodeFrame,
  encodeFrame,
  type Frame,
} from './chunker';

const fileId = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => i % 251);

describe('chunksOf', () => {
  it('splits into 64 KB chunks, the last one holding the rest', () => {
    const file = bytes(2 * CHUNK_SIZE + 1);
    const chunks = [...chunksOf(fileId, file.buffer)];

    expect(
      chunks.map(c => [c.index, c.totalChunks, c.data.byteLength]),
    ).toEqual([
      [0, 3, 65_536],
      [1, 3, 65_536],
      [2, 3, 1],
    ]);
    expect(new Uint8Array(chunks[2].data)[0]).toBe(file[2 * CHUNK_SIZE]);
  });

  it('yields nothing for an empty file', () => {
    expect([...chunksOf(fileId, new ArrayBuffer(0))]).toEqual([]);
  });
});

describe('encodeFrame / decodeFrame', () => {
  it('round-trips every frame kind', () => {
    const data = bytes(10).buffer;
    for (const frame of [
      { kind: 'chunk', fileId, index: 7, totalChunks: 9, data },
      { kind: 'progress', percent: 42.5, speed: 1e6, secondsLeft: Infinity },
      { kind: 'done', sha256: [] },
      { kind: 'done', sha256: ['ab'.repeat(32), '0f'.repeat(32)] },
      { kind: 'cancel' },
      { kind: 'error', code: 'HASH_MISMATCH' },
      { kind: 'error', code: 'CHANNEL_LOST' },
      { kind: 'resume', file: 1, chunk: 160, token: fileId },
    ] satisfies Frame[]) {
      expect(decodeFrame(encodeFrame(frame))).toEqual(frame);
    }
  });

  it('keeps chunk framing small (DESIGN: 64 KB payload + header)', () => {
    const [chunk] = chunksOf(fileId, bytes(CHUNK_SIZE).buffer);
    expect(encodeFrame(chunk).byteLength).toBeLessThan(CHUNK_SIZE + 64);
  });

  it('rejects garbage from the peer', () => {
    for (const junk of [
      new ArrayBuffer(0),
      Uint8Array.of(99).buffer, // unknown kind
      Uint8Array.of(0, 1, 2).buffer, // chunk header cut short
      Uint8Array.of(1, 0).buffer, // progress cut short
      Uint8Array.of(4, 9).buffer, // unknown error code
      Uint8Array.of(2, 1).buffer, // done with a partial digest
      Uint8Array.of(5, 0, 0).buffer, // resume cut short
      Uint8Array.of(3, 0).buffer, // cancel with trailing bytes
    ]) {
      expect(decodeFrame(junk)).toBeUndefined();
    }
  });
});
