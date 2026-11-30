/**
 * Saves a received file where the user can find it. Android: Download/WebDrop.
 * iOS: the app's Documents folder, which the Files app shows as
 * On My iPhone › WebDrop (UIFileSharingEnabled in Info.plist).
 */
import { PermissionsAndroid, Platform } from 'react-native';
import RNFS from 'react-native-fs';

// A Hermes global that React Native's types leave out.
declare function btoa(binary: string): string;

// ponytail: the whole file goes through one base64 string (RNFS writes
// strings only); stream with RNFS.appendFile per chunk if big files run out
// of memory.
function toBase64(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

let scratch = 0;

/** SHA-256 (hex) by native code: the JS hash is too slow on Hermes. */
export async function sha256Of(data: ArrayBuffer): Promise<string> {
  // shortcut: writes the file once more just to hash it; hash while saving if large files get slow.
  const path = `${RNFS.CachesDirectoryPath}/webdrop-hash-${scratch++}`;
  await RNFS.writeFile(path, toBase64(data), 'base64');
  try {
    return await RNFS.hash(path, 'sha256');
  } finally {
    RNFS.unlink(path).catch(() => {});
  }
}

// Saves run one at a time, so two same-named files can't pick the same free
// name.
let queue: Promise<unknown> = Promise.resolve();

/**
 * Writes `data` as `name` (from the peer, so made a plain file name) without
 * replacing a file already there; returns the path it was saved at.
 */
export function saveReceived(name: string, data: ArrayBuffer) {
  const saved = queue.then(() => save(name, data));
  queue = saved.catch(() => {});
  return saved;
}

async function save(name: string, data: ArrayBuffer): Promise<string> {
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
  await RNFS.writeFile(path, toBase64(data), 'base64');
  if (android) await RNFS.scanFile(path); // so it shows in Downloads apps
  return path;
}
