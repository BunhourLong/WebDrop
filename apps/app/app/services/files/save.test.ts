import { PermissionsAndroid, Platform } from 'react-native';
import RNFS from 'react-native-fs';
import { saveDocuments } from '@react-native-documents/picker';
import { Linking } from 'react-native';
import {
  placeOf,
  receiveTo,
  rememberSaved,
  savedFiles,
  showFolder,
} from './save';

jest.mock('@react-native-documents/picker', () => ({
  saveDocuments: jest.fn(async () => [{ uri: 'file:///chosen', name: 'x', error: null }]),
  isErrorWithCode: (e: { code?: string }) => !!e?.code,
  errorCodes: { OPERATION_CANCELED: 'OPERATION_CANCELED' },
}));

jest.mock('react-native-fs', () => ({
  DocumentDirectoryPath: '/docs',
  DownloadDirectoryPath: '/download',
  mkdir: jest.fn(async () => {}),
  exists: jest.fn(async () => false),
  CachesDirectoryPath: '/cache',
  appendFile: jest.fn(async () => {}),
  moveFile: jest.fn(async () => {}),
  unlink: jest.fn(async () => {}),
  hash: jest.fn(async () => 'cafe'),
  scanFile: jest.fn(async () => []),
}));

const fs = RNFS as jest.Mocked<typeof RNFS>;
const bytes = new Uint8Array([104, 105]).buffer; // "hi"

beforeEach(() => {
  jest.clearAllMocks();
  // clearAllMocks keeps implementations, so one test's would leak into the next.
  fs.exists.mockResolvedValue(false);
  fs.moveFile.mockResolvedValue(undefined);
});

/** Receives `data` as `name` and saves it; the path it was moved to. */
async function saveReceived(name: string, data: ArrayBuffer) {
  const sink = receiveTo(name);
  await sink.write(data);
  await sink.save();
  return fs.moveFile.mock.calls.at(-1)![1];
}

test('iOS: into Documents, which Files shows as On My iPhone › WebDrop', async () => {
  Platform.OS = 'ios';
  expect(await saveReceived('hi.txt', bytes)).toBe('/docs/hi.txt');
  const scratch = fs.appendFile.mock.calls[0][0];
  expect(scratch).toMatch(/^\/cache\/webdrop-.*\.part$/);
  expect(fs.appendFile).toHaveBeenCalledWith(scratch, 'aGk=', 'base64');
  expect(fs.moveFile).toHaveBeenCalledWith(scratch, '/docs/hi.txt');
});

test('Android: into Download/WebDrop, made first, then media-scanned', async () => {
  Platform.OS = 'android';
  Object.defineProperty(Platform, 'Version', { get: () => 34 });
  const path = '/download/WebDrop/hi.txt';
  expect(await saveReceived('hi.txt', bytes)).toBe(path);
  expect(fs.mkdir).toHaveBeenCalledWith('/download/WebDrop');
  expect(fs.moveFile).toHaveBeenCalledWith(expect.any(String), path);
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
  expect(fs.moveFile).not.toHaveBeenCalled();

  ask.mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
  expect(await saveReceived('hi.txt', bytes)).toBe('/download/WebDrop/hi.txt');
});

test('two same-named files arriving together both survive', async () => {
  Platform.OS = 'ios';
  const written = new Set<string>();
  fs.exists.mockImplementation(async p => written.has(p));
  fs.moveFile.mockImplementation(async (_from, p) => {
    await new Promise(r => setTimeout(() => r(undefined), 1));
    written.add(p);
  });
  const paths = await Promise.all([
    saveReceived('a.txt', bytes),
    saveReceived('a.txt', bytes),
  ]);
  expect(paths).toEqual(['/docs/a.txt', '/docs/a (1).txt']);
});

test('buffers chunks into ~1 MB writes and hashes the scratch file', async () => {
  const sink = receiveTo('big.bin');
  const chunk = new ArrayBuffer(64 * 1024);
  for (let i = 0; i < 20; i++) await sink.write(chunk); // 1.25 MB
  expect(fs.appendFile).toHaveBeenCalledTimes(1); // the first full MB
  expect(await sink.sha256!()).toBe('cafe'); // flushes the rest first
  expect(fs.appendFile).toHaveBeenCalledTimes(2);
  const scratch = fs.appendFile.mock.calls[0][0];
  expect(fs.hash).toHaveBeenCalledWith(scratch, 'sha256');
});

test('a discarded file is removed, never moved', async () => {
  const sink = receiveTo('x.bin');
  await sink.write(new ArrayBuffer(8));
  sink.discard();
  expect(fs.unlink).toHaveBeenCalled();
  expect(fs.moveFile).not.toHaveBeenCalled();
});

test('iOS: then asks where to save it, moving the file there', async () => {
  Platform.OS = 'ios';
  await saveReceived('my notes#1.txt', bytes);
  await new Promise<void>(r => setTimeout(r, 0)); // the sheet opens after the save
  expect(saveDocuments).toHaveBeenCalledWith({
    sourceUris: ['file:///docs/my%20notes%231.txt'],
    copy: false,
  });
});

test('iOS: backing out of "Save to…" keeps the file and says nothing', async () => {
  Platform.OS = 'ios';
  jest.mocked(saveDocuments).mockRejectedValueOnce({ code: 'OPERATION_CANCELED' });
  const onError = jest.fn();
  const sink = receiveTo('a.txt', onError);
  await sink.write(bytes);
  await sink.save();
  await new Promise<void>(r => setTimeout(r, 0));
  expect(onError).not.toHaveBeenCalled();
  expect(fs.unlink).not.toHaveBeenCalled();
});

test('Android: saves to Download/WebDrop without asking', async () => {
  Platform.OS = 'android';
  Object.defineProperty(Platform, 'Version', { get: () => 34 });
  await saveReceived('hi.txt', bytes);
  await new Promise<void>(r => setTimeout(r, 0));
  expect(saveDocuments).not.toHaveBeenCalled();
});

test('Android: says where it saved: Download/WebDrop', async () => {
  Platform.OS = 'android';
  Object.defineProperty(Platform, 'Version', { get: () => 34 });
  const onSaved = jest.fn();
  const sink = receiveTo('hi.txt', undefined, onSaved);
  await sink.write(bytes);
  await sink.save();
  expect(onSaved).toHaveBeenCalledWith({
    name: 'hi.txt',
    folder: '/download/WebDrop',
  });
});

test('iOS: says where the file went, and opens Files at that folder', async () => {
  Platform.OS = 'ios';
  jest.mocked(saveDocuments).mockResolvedValueOnce([
    {
      uri: 'file:///private/var/mobile/Library/Mobile%20Documents/com~apple~CloudDocs/Downloads/a.txt',
      name: 'a.txt',
      error: null,
    },
  ]);
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const onSaved = jest.fn();
  const sink = receiveTo('a.txt', undefined, onSaved);
  await sink.write(bytes);
  await sink.save();
  await new Promise<void>(r => setTimeout(r, 0));
  const saved = onSaved.mock.calls[0][0];
  expect(saved.name).toBe('a.txt');
  expect(placeOf(saved.folder)).toBe('iCloud Drive › Downloads');
  await showFolder(saved.folder);
  expect(open).toHaveBeenCalledWith(
    'shareddocuments:///private/var/mobile/Library/Mobile%20Documents/com~apple~CloudDocs/Downloads',
  );
});

test('iOS: backing out still says where the file is: the WebDrop folder', async () => {
  Platform.OS = 'ios';
  jest.mocked(saveDocuments).mockRejectedValueOnce({ code: 'OPERATION_CANCELED' });
  const onSaved = jest.fn();
  const sink = receiveTo('a.txt', undefined, onSaved);
  await sink.write(bytes);
  await sink.save();
  await new Promise<void>(r => setTimeout(r, 0));
  expect(onSaved.mock.calls[0][0]).toEqual({ name: 'a.txt', folder: '/docs' });
});

test('names folders the way the Files app does', () => {
  expect(placeOf('/docs')).toBe('On My iPhone › WebDrop');
  expect(placeOf('/private/docs/sub')).toBe('On My iPhone › WebDrop › sub');
  expect(
    placeOf('/var/mobile/Containers/Shared/AppGroup/X/File Provider Storage/Music'),
  ).toBe('On My iPhone › Music');
  expect(placeOf('/Volumes/USB/Photos')).toBe('Photos');
  expect(placeOf('/download/WebDrop')).toBe('Download › WebDrop');
});

test('remembers where each received file went, per transfer, locally', () => {
  const kept = new Map<string, string>();
  const storage = {
    getString: (k: string) => kept.get(k),
    set: (k: string, v: string) => {
      kept.set(k, v);
    },
    delete: (k: string) => {
      kept.delete(k);
    },
    clearAll: () => kept.clear(),
  };
  rememberSaved(storage, 'offer-1', 'a.txt', { name: 'a 2.txt', folder: '/f' });
  rememberSaved(storage, 'offer-1', 'b.txt', { name: 'b.txt', folder: '/g' });
  expect(savedFiles(storage, 'offer-1')).toEqual({
    'a.txt': { name: 'a 2.txt', folder: '/f' },
    'b.txt': { name: 'b.txt', folder: '/g' },
  });
  expect(savedFiles(storage, 'offer-2')).toEqual({});
});
