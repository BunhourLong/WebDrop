/**
 * Saves a received file where the user can find it. Android: Download/WebDrop.
 * iOS: the app's Documents folder, which the Files app shows as
 * On My iPhone › WebDrop (UIFileSharingEnabled in Info.plist), then a
 * "Save to…" sheet to move it wherever the user likes.
 */
import { Linking, PermissionsAndroid, Platform } from 'react-native';
import RNFS from 'react-native-fs';
import {
  errorCodes,
  isErrorWithCode,
  saveDocuments,
} from '@react-native-documents/picker';
import { readJson, type FileSink, type Storage } from '@webdrop/client';

// A Hermes global that React Native's types leave out.
declare function btoa(binary: string): string;

// RNFS writes strings only, so each block crosses as base64.
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Chunks are gathered to this much before a write: fewer native calls. */
const BLOCK = 1024 * 1024;
let part = 0;

/**
 * Streams a received file to a scratch file, so it never has to fit in
 * memory; once the transfer checks it, `save` moves it where the user finds
 * it as `name` (from the peer, so made a plain file name) without replacing
 * a file already there. `onError` hears why a save failed (it rejects too).
 */
/** Where a saved file ended up, for the user. */
export type SavedTo = {
  /** As saved: the user may rename it, or iOS add " 2". */
  name: string;
  folder: string;
};

/** Opens the Files app at a folder. */
export const showFolder = (folder: string) =>
  Linking.openURL(`shareddocuments://${encodePath(folder)}`);

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

/** Where received files went, by transfer: this device's paths, kept local. */
const SAVED_KEY = 'webdrop.saved';
const SAVED_LIMIT = 200; // the history's cap
type SavedFiles = Record<string, Record<string, SavedTo>>;

/** Remembers where `offered` (a transfer's file, by name) was saved. */
export function rememberSaved(
  storage: Storage,
  offerId: string,
  offered: string,
  saved: SavedTo,
) {
  const all = readJson<SavedFiles>(storage, SAVED_KEY, {});
  all[offerId] = { ...all[offerId], [offered]: saved };
  const ids = Object.keys(all);
  for (const old of ids.slice(0, ids.length - SAVED_LIMIT)) delete all[old];
  storage.set(SAVED_KEY, JSON.stringify(all));
}

/** Where a transfer's files were saved, by offered name. */
export const savedFiles = (storage: Storage, offerId: string) =>
  readJson<SavedFiles>(storage, SAVED_KEY, {})[offerId] ?? {};

export function receiveTo(
  name: string,
  onError?: (message: string) => void,
  onSaved?: (saved: SavedTo) => void,
): FileSink {
  const scratch = `${RNFS.CachesDirectoryPath}/webdrop-${Date.now()}-${part++}.part`;
  let pending: ArrayBuffer[] = [];
  let size = 0;
  async function flush() {
    const out = new Uint8Array(size);
    let at = 0;
    for (const c of pending) {
      out.set(new Uint8Array(c), at);
      at += c.byteLength;
    }
    pending = [];
    size = 0;
    await RNFS.appendFile(scratch, toBase64(out), 'base64'); // creates it too
  }
  return {
    async write(data) {
      pending.push(data);
      size += data.byteLength;
      if (size >= BLOCK) await flush();
    },
    async sha256() {
      await flush();
      return RNFS.hash(scratch, 'sha256');
    },
    async save() {
      await flush();
      const saved = queue.then(() => place(name, scratch));
      queue = saved.catch(() => {});
      const path = await saved.catch((e: unknown) => {
        onError?.(e instanceof Error ? e.message : 'Could not save file');
        throw e;
      });
      if (Platform.OS === 'ios') {
        // Not awaited: the transfer is done; the user picks a place after.
        askWhere(path, onError, onSaved);
      } else {
        onSaved?.({
          name: path.split('/').pop()!,
          folder: path.slice(0, path.lastIndexOf('/')),
        });
      }
    },
    discard() {
      pending = [];
      RNFS.unlink(scratch).catch(() => {}); // never written, or already moved
    },
  };
}

// One "Save to…" sheet at a time: a second can't open over the first.
let asking: Promise<unknown> = Promise.resolve();

/**
 * iOS: lets the user choose where the saved file goes, like a browser's
 * download prompt. Moved, not copied (no second 250 MB copy); backing out
 * leaves it in On My iPhone › WebDrop.
 */
function askWhere(
  path: string,
  onError?: (message: string) => void,
  onSaved?: (saved: SavedTo) => void,
) {
  const kept = { uri: `file://${encodePath(path)}`, name: path.split('/').pop()! };
  asking = asking
    .then(() => saveDocuments({ sourceUris: [kept.uri], copy: false }))
    .then(
      ([moved]) => {
        if (moved.error) onError?.(moved.error);
        return moved.error ? kept : { uri: moved.uri, name: moved.name ?? kept.name };
      },
      (e: unknown) => {
        if (!isErrorWithCode(e) || e.code !== errorCodes.OPERATION_CANCELED) {
          onError?.(e instanceof Error ? e.message : 'Could not save file');
        }
        return kept; // backed out: it stays in On My iPhone › WebDrop
      },
    )
    .then(({ uri, name }) => {
      const at = decodeURIComponent(uri.replace(/^file:\/\//, ''));
      onSaved?.({ name, folder: at.slice(0, at.lastIndexOf('/')) });
    });
}

/** A folder as the Files app names it: "iCloud Drive › Downloads". */
export function placeOf(folder: string): string {
  const f = folder.replace(/^\/private/, '');
  const roots: [string, string[]][] = [
    [RNFS.DocumentDirectoryPath.replace(/^\/private/, ''), ['On My iPhone', 'WebDrop']],
    ['/Mobile Documents/com~apple~CloudDocs', ['iCloud Drive']],
    ['/File Provider Storage', ['On My iPhone']],
    [RNFS.DownloadDirectoryPath, ['Download']],
  ];
  for (const [root, names] of roots) {
    // DownloadDirectoryPath is undefined on iOS.
    const at = root ? (f + '/').indexOf(root + '/') : -1;
    if (at >= 0) {
      const rest = f.slice(at + root.length).split('/').filter(Boolean);
      return [...names, ...rest].join(' › ');
    }
  }
  return f.split('/').pop() || f;
}

// Saves run one at a time, so two same-named files can't pick the same free
// name.
let queue: Promise<unknown> = Promise.resolve();

async function place(name: string, scratch: string): Promise<string> {
  const android = Platform.OS === 'android';
  const dir = android
    ? `${RNFS.DownloadDirectoryPath}/WebDrop`
    : RNFS.DocumentDirectoryPath;
  if (android && Number(Platform.Version) < 30) {
    // Android 10 and older: shared Download needs the storage permission.
    const answer = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
    );
    if (answer !== PermissionsAndroid.RESULTS.GRANTED) {
      throw new Error('Storage permission is needed to save files');
    }
  }
  if (android) await RNFS.mkdir(dir);
  const safe = name.replace(/[/\\:\0]/g, '_').replace(/^\./, '_');
  const dot = safe.lastIndexOf('.');
  const [base, ext] =
    dot > 0 ? [safe.slice(0, dot), safe.slice(dot)] : [safe, ''];
  let path = `${dir}/${safe}`;
  for (let n = 1; await RNFS.exists(path); n++) {
    path = `${dir}/${base} (${n})${ext}`;
  }
  await RNFS.moveFile(scratch, path);
  if (android) await RNFS.scanFile(path); // so it shows in Downloads apps
  return path;
}
