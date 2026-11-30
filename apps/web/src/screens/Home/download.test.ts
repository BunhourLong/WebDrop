import type { OfferedFile } from '@webdrop/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { download } from './download';

const MB = 1024 * 1024;
const RealBlob = Blob;
// The parts of every Blob built: the folds, then the one from save().
const built: BlobPart[][] = [];

class SpyBlob extends RealBlob {
  constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
    super(parts, options);
    built.push(parts ?? []);
  }
}

// Bigger than any test writes, so only the 64 MB rule folds.
const file: OfferedFile = {
  fileId: 'f1',
  name: 'movie.mp4',
  size: 1024 * MB,
  mime: 'video/mp4',
};

const createObjectURL = vi.fn((_blob: Blob) => 'blob:test');
const { createObjectURL: realCreate, revokeObjectURL: realRevoke } = URL;

beforeEach(() => {
  built.length = 0;
  createObjectURL.mockClear();
  vi.stubGlobal('Blob', SpyBlob);
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

afterEach(() => {
  URL.createObjectURL = realCreate;
  URL.revokeObjectURL = realRevoke;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The Blob handed to the browser by the last save(). */
const savedBlob = (): Blob => createObjectURL.mock.calls[0][0];

test('folds every 64 MB of chunks into one Blob and keeps the tail', async () => {
  const sink = download(file);
  for (let i = 0; i < 65; i++) await sink.write(new ArrayBuffer(MB));
  await sink.save();

  const parts = built[built.length - 1];
  expect(parts).toHaveLength(2);
  expect(parts[0]).toBeInstanceOf(RealBlob);
  expect((parts[0] as Blob).size).toBe(64 * MB);
  expect((parts[1] as ArrayBuffer).byteLength).toBe(MB);
});

test.each([
  [3, 5],
  [65, MB],
])(
  'saves a Blob of all %i chunks of %i bytes, typed as the file',
  async (count, bytes) => {
    const sink = download(file);
    for (let i = 0; i < count; i++) await sink.write(new ArrayBuffer(bytes));
    await sink.save();

    expect(savedBlob().size).toBe(count * bytes);
    expect(savedBlob().type).toBe('video/mp4');
  },
);

test('discard drops the chunks written so far, folded or not', async () => {
  const sink = download(file);
  for (let i = 0; i < 65; i++) await sink.write(new ArrayBuffer(MB));
  sink.discard();
  await sink.write(new ArrayBuffer(3));
  await sink.save();

  expect(savedBlob().size).toBe(3);
});

test('folds a whole file under 64 MB once its last chunk arrives', async () => {
  // Every file of an offer is saved only after the last one arrives.
  const sink = download({ ...file, size: 3 * MB });
  for (let i = 0; i < 3; i++) await sink.write(new ArrayBuffer(MB));

  expect(built).toHaveLength(1);
  expect((built[0] as ArrayBuffer[]).length).toBe(3);
});

test('keeps byte order across several folds', async () => {
  const sink = download(file);
  for (let i = 0; i < 130; i++)
    await sink.write(new Uint8Array(MB).fill(i).buffer);
  await sink.save();

  const blob = savedBlob();
  const at = (chunk: number) =>
    new Promise<number>(resolve => {
      // jsdom's Blob has no arrayBuffer().
      const reader = new FileReader();
      reader.onload = () =>
        resolve(new Uint8Array(reader.result as ArrayBuffer)[0]);
      reader.readAsArrayBuffer(blob.slice(chunk * MB, chunk * MB + 1));
    });
  expect(await Promise.all([0, 63, 64, 127, 128, 129].map(at))).toEqual([
    0, 63, 64, 127, 128, 129,
  ]);
});
