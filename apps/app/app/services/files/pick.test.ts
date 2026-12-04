import RNFS from 'react-native-fs';
import { sendable, sendableAll } from './pick';

jest.mock('@react-native-documents/picker', () => ({}));
jest.mock('react-native-fs', () => ({
  CachesDirectoryPath: '/cache',
  read: jest.fn(async () => 'AQID'), // bytes 1, 2, 3
  hash: jest.fn(async () => 'beef'),
  stat: jest.fn(),
  copyFile: jest.fn(async () => {}),
  unlink: jest.fn(async () => {}),
}));

// A Hermes and Node global that React Native's types leave out.
declare function btoa(binary: string): string;

const fs = RNFS as jest.Mocked<typeof RNFS>;
const statWithSize = (size: number) =>
  ({ size } as Awaited<ReturnType<typeof fs.stat>>);
const picked = (uri: string, size = 3) => ({
  name: 'a b.bin',
  mime: 'application/octet-stream',
  size,
  uri,
});

beforeEach(() => {
  jest.clearAllMocks();
  fs.stat.mockReset().mockResolvedValue(statWithSize(9));
});

test('hashes natively and reads only the asked range, by decoded path', async () => {
  const f = await sendable(picked('file:///tmp/a%20b.bin'));
  expect(f).toMatchObject({ name: 'a b.bin', size: 9, sha256: 'beef' });
  expect(fs.stat).toHaveBeenCalledWith('/tmp/a b.bin');
  expect(fs.hash).toHaveBeenCalledWith('/tmp/a b.bin', 'sha256');
  const data = 'read' in f ? await f.read(1024, 1027) : undefined;
  expect(fs.read).toHaveBeenCalledWith('/tmp/a b.bin', 3, 1024, 'base64');
  expect([...new Uint8Array(data!)]).toEqual([1, 2, 3]);
});

test.each([
  [1, 2],
  [7, 30],
  [17, 4113],
  [65_537, 65_537 + 65_536],
])(
  'reads exactly bytes %i to %i at an unaligned offset',
  async (start, end) => {
    // The fake file's byte at offset i is i % 256.
    fs.read.mockImplementationOnce(async (_path, length = 0, position = 0) =>
      btoa(
        Array.from({ length }, (_, i) =>
          String.fromCharCode((position + i) % 256),
        ).join(''),
      ),
    );
    fs.stat.mockResolvedValueOnce(statWithSize(end));
    const f = await sendable(picked('file:///tmp/x'));
    const data = 'read' in f ? await f.read(start, end) : undefined;

    expect(fs.read).toHaveBeenCalledWith(
      '/tmp/x',
      end - start,
      start,
      'base64',
    );
    const bytes = new Uint8Array(data!);
    expect(bytes.length).toBe(end - start);
    expect(bytes[0]).toBe(start % 256);
    expect(bytes[bytes.length - 1]).toBe((end - 1) % 256);
  },
);

test('asks the file for its size when the picker gave none', async () => {
  expect(await sendable(picked('file:///tmp/x', 0))).toMatchObject({ size: 9 });
});

test('uses the local size when the picker overstates it', async () => {
  expect(await sendable(picked('file:///tmp/x', 999))).toMatchObject({
    size: 9,
  });
});

test.each([
  [0, 0],
  [NaN, 5],
])('reports the expected size when stat returns %s', async (size, expected) => {
  fs.stat.mockResolvedValueOnce(statWithSize(size));
  expect(await sendable(picked('file:///tmp/x', 5))).toMatchObject({
    size: expected,
  });
});

test('copies an Android content:// file once, then hashes and reads the copy', async () => {
  const uri = 'content://docs/1';
  const f = await sendable(picked(uri));
  const copy = fs.copyFile.mock.calls[0][1];
  expect(fs.copyFile).toHaveBeenCalledWith(uri, copy);
  expect(fs.stat).toHaveBeenCalledWith(copy);
  expect(fs.hash).toHaveBeenCalledWith(copy, 'sha256');
  expect(fs.unlink).not.toHaveBeenCalled(); // kept until the transfer ends

  const data = 'read' in f ? await f.read(0, 3) : undefined;
  expect(fs.read).toHaveBeenCalledWith(copy, 3, 0, 'base64');
  expect([...new Uint8Array(data!)]).toEqual([1, 2, 3]);

  f.cleanup?.();
  expect(fs.unlink).toHaveBeenCalledWith(copy);
});

test.each(['stat', 'hash'] as const)(
  'drops the cache copy when %s fails',
  async operation => {
    const error = new Error(`no ${operation}`);
    fs[operation].mockRejectedValueOnce(error);
    await expect(sendable(picked('content://docs/2'))).rejects.toBe(error);
    expect(fs.unlink).toHaveBeenCalledWith(fs.copyFile.mock.calls[0][1]);
  },
);

test('tries to remove a partial cache copy and preserves the copy error', async () => {
  const error = new Error('ENOSPC');
  fs.copyFile.mockRejectedValueOnce(error);
  fs.unlink.mockRejectedValueOnce(new Error('could not unlink'));

  await expect(sendable(picked('content://docs/3'))).rejects.toBe(error);

  const copy = fs.copyFile.mock.calls[0][1];
  expect(copy).toMatch(/^\/cache\/webdrop-send-\d+$/);
  expect(fs.unlink).toHaveBeenCalledWith(copy);
});

test('drops a prepared file when another file in the batch fails', async () => {
  const error = new Error('no hash for second file');
  fs.hash.mockResolvedValueOnce('beef').mockRejectedValueOnce(error);

  await expect(
    sendableAll([picked('content://docs/1'), picked('content://docs/2')]),
  ).rejects.toBe(error);

  const firstCopy = fs.copyFile.mock.calls[0][1];
  expect(fs.unlink).toHaveBeenCalledWith(firstCopy);
});
