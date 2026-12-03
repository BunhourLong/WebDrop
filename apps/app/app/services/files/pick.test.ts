import RNFS from 'react-native-fs';
import { sendable, sendableAll } from './pick';

jest.mock('@react-native-documents/picker', () => ({}));
jest.mock('react-native-fs', () => ({
  CachesDirectoryPath: '/cache',
  read: jest.fn(async () => 'AQID'), // bytes 1, 2, 3
  hash: jest.fn(async () => 'beef'),
  stat: jest.fn(async () => ({ size: 9 })),
  copyFile: jest.fn(async () => {}),
  unlink: jest.fn(async () => {}),
}));

const fs = RNFS as jest.Mocked<typeof RNFS>;
const picked = (uri: string, size = 3) => ({
  name: 'a b.bin',
  mime: 'application/octet-stream',
  size,
  uri,
});

beforeEach(() => jest.clearAllMocks());

test('hashes natively and reads only the asked range, by decoded path', async () => {
  const f = await sendable(picked('file:///tmp/a%20b.bin'));
  expect(f).toMatchObject({ name: 'a b.bin', size: 3, sha256: 'beef' });
  expect(fs.hash).toHaveBeenCalledWith('/tmp/a b.bin', 'sha256');
  const data = 'read' in f ? await f.read(1024, 1027) : undefined;
  expect(fs.read).toHaveBeenCalledWith('/tmp/a b.bin', 3, 1024, 'base64');
  expect([...new Uint8Array(data!)]).toEqual([1, 2, 3]);
});

test('asks the file for its size when the picker gave none', async () => {
  expect(await sendable(picked('file:///tmp/x', 0))).toMatchObject({ size: 9 });
});

test('copies an Android content:// file once, then hashes and reads the copy', async () => {
  const uri = 'content://docs/1';
  const f = await sendable(picked(uri));
  const copy = fs.copyFile.mock.calls[0][1];
  expect(fs.copyFile).toHaveBeenCalledWith(uri, copy);
  expect(fs.hash).toHaveBeenCalledWith(copy, 'sha256');
  expect(fs.unlink).not.toHaveBeenCalled(); // kept until the transfer ends

  const data = 'read' in f ? await f.read(0, 3) : undefined;
  expect(fs.read).toHaveBeenCalledWith(copy, 3, 0, 'base64');
  expect([...new Uint8Array(data!)]).toEqual([1, 2, 3]);

  f.cleanup?.();
  expect(fs.unlink).toHaveBeenCalledWith(copy);
});

test('drops the cache copy when the file cannot be prepared', async () => {
  fs.hash.mockRejectedValueOnce(new Error('no hash'));
  await expect(sendable(picked('content://docs/2'))).rejects.toThrow('no hash');
  expect(fs.unlink).toHaveBeenCalledWith(fs.copyFile.mock.calls[0][1]);
});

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
