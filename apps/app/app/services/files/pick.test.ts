import RNFS from 'react-native-fs';
import { hashPicked, readPicked, type PickedFile } from './pick';

jest.mock('@react-native-documents/picker', () => ({
  pick: jest.fn(),
  isErrorWithCode: jest.fn(),
  errorCodes: { OPERATION_CANCELED: 'OPERATION_CANCELED' },
}));

jest.mock('react-native-fs', () => ({
  CachesDirectoryPath: '/cache',
  copyFile: jest.fn(async () => {}),
  hash: jest.fn(async () => 'deadbeef'),
  unlink: jest.fn(async () => {}),
  readFile: jest.fn(async () => ''),
}));

const fs = RNFS as jest.Mocked<typeof RNFS>;
// A Hermes global (and Node's) that React Native's types leave out.
declare function btoa(binary: string): string;
const sevens = (n: number) => btoa('\x07'.repeat(n));
const file = (uri: string): PickedFile => ({
  name: 'a.bin',
  mime: 'application/octet-stream',
  size: 10,
  uri,
});

beforeEach(() => jest.clearAllMocks());

test('hashes percent-encoded file:// URIs directly', async () => {
  expect(await hashPicked(file('file:///tmp/my%20file%231.pdf'))).toBe(
    'deadbeef',
  );
  expect(fs.copyFile).not.toHaveBeenCalled();
  expect(fs.hash).toHaveBeenCalledWith('/tmp/my file#1.pdf', 'sha256');
});

test('copies Android content:// URIs to cache, hashes, and cleans up', async () => {
  expect(
    await hashPicked(file('content://com.android.providers/document/1')),
  ).toBe('deadbeef');
  expect(fs.copyFile).toHaveBeenCalledWith(
    'content://com.android.providers/document/1',
    '/cache/webdrop-pick-hash-0',
  );
  expect(fs.hash).toHaveBeenCalledWith('/cache/webdrop-pick-hash-0', 'sha256');
  expect(fs.unlink).toHaveBeenCalledWith('/cache/webdrop-pick-hash-0');
});

test('decodes a file in pieces to the exact bytes', async () => {
  const size = 3 * 1024 * 1024 + 2; // one full piece and a padded tail
  fs.readFile.mockResolvedValue(sevens(size));
  const out = new Uint8Array(await readPicked(file('file:///a')));
  expect(out.length).toBe(size);
  expect(out.every(b => b === 7)).toBe(true);
});
