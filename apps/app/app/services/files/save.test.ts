import { PermissionsAndroid, Platform } from 'react-native';
import RNFS from 'react-native-fs';
import { saveReceived } from './save';

jest.mock('react-native-fs', () => ({
  DocumentDirectoryPath: '/docs',
  DownloadDirectoryPath: '/download',
  mkdir: jest.fn(async () => {}),
  exists: jest.fn(async () => false),
  writeFile: jest.fn(async () => {}),
  scanFile: jest.fn(async () => []),
}));

const fs = RNFS as jest.Mocked<typeof RNFS>;
const bytes = new Uint8Array([104, 105]).buffer; // "hi"

beforeEach(() => jest.clearAllMocks());

test('iOS: into Documents, which Files shows as On My iPhone › WebDrop', async () => {
  Platform.OS = 'ios';
  expect(await saveReceived('hi.txt', bytes)).toBe('/docs/hi.txt');
  expect(fs.writeFile).toHaveBeenCalledWith('/docs/hi.txt', 'aGk=', 'base64');
});

test('Android: into Download/WebDrop, made first, then media-scanned', async () => {
  Platform.OS = 'android';
  Object.defineProperty(Platform, 'Version', { get: () => 34 });
  const path = '/download/WebDrop/hi.txt';
  expect(await saveReceived('hi.txt', bytes)).toBe(path);
  expect(fs.mkdir).toHaveBeenCalledWith('/download/WebDrop');
  expect(fs.writeFile).toHaveBeenCalledWith(path, 'aGk=', 'base64');
  expect(fs.scanFile).toHaveBeenCalledWith(path);
});

test("the peer's name can't leave the folder or replace a file", async () => {
  Platform.OS = 'ios';
  expect(await saveReceived('../../Library/x.txt', bytes)).toBe(
    '/docs/_._.._Library_x.txt',
  );
  expect(await saveReceived('..', bytes)).toBe('/docs/_.');

  const taken = new Set(['/docs/cat.jpg', '/docs/cat (1).jpg']);
  fs.exists.mockImplementation(async p => taken.has(p));
  expect(await saveReceived('cat.jpg', bytes)).toBe('/docs/cat (2).jpg');
  taken.add('/docs/notes');
  expect(await saveReceived('notes', bytes)).toBe('/docs/notes (1)');
});

test('Android 10 and older ask for storage first; no write if refused', async () => {
  Platform.OS = 'android';
  Object.defineProperty(Platform, 'Version', { get: () => 29 });
  const ask = jest
    .spyOn(PermissionsAndroid, 'request')
    .mockResolvedValue(PermissionsAndroid.RESULTS.DENIED);
  await expect(saveReceived('hi.txt', bytes)).rejects.toThrow(
    'Storage permission is needed to save files',
  );
  expect(ask).toHaveBeenCalledWith(
    PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
  );
  expect(fs.writeFile).not.toHaveBeenCalled();

  ask.mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
  expect(await saveReceived('hi.txt', bytes)).toBe('/download/WebDrop/hi.txt');
});

test('two same-named files arriving together both survive', async () => {
  Platform.OS = 'ios';
  const written = new Set<string>();
  fs.exists.mockImplementation(async p => written.has(p));
  fs.writeFile.mockImplementation(async p => {
    await new Promise(r => setTimeout(() => r(undefined), 1));
    written.add(p);
  });
  const paths = await Promise.all([
    saveReceived('a.txt', bytes),
    saveReceived('a.txt', bytes),
  ]);
  expect(paths).toEqual(['/docs/a.txt', '/docs/a (1).txt']);
});
