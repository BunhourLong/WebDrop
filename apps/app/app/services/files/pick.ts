/**
 * Picking files to send. Android hands back a `content://` uri; `sendable`
 * copies it once into the cache so it can be hashed and read by seeking,
 * then drops that copy when the transfer ends.
 */
import {
  errorCodes,
  isErrorWithCode,
  pick,
} from '@react-native-documents/picker';
import type { OutgoingFile } from '@webdrop/client';
import RNFS from 'react-native-fs';

// A Hermes global that React Native's types leave out.
declare function atob(base64: string): string;

/** A file chosen for sending: what the offer needs, plus where to read it. */
export type PickedFile = {
  name: string;
  mime: string;
  size: number;
  uri: string;
};

/** The user's choice; empty when they back out. */
export async function pickFiles(): Promise<PickedFile[]> {
  try {
    const picked = await pick({ allowMultiSelection: true });
    return picked.map(f => ({
      name: f.name ?? 'file',
      mime: f.type ?? 'application/octet-stream',
      size: f.size ?? 0,
      uri: f.uri,
    }));
  } catch (e) {
    if (isErrorWithCode(e) && e.code === errorCodes.OPERATION_CANCELED) {
      return [];
    }
    throw e;
  }
}

/** The native path: RNFS takes file:// URIs undecoded, so decode them. */
const pathOf = (file: PickedFile) =>
  file.uri.startsWith('file://')
    ? decodeURIComponent(file.uri.slice('file://'.length))
    : file.uri; // Android content://

function toBytes(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

let scratch = 0;

/**
 * A local copy of an Android `content://` file. Its provider stream can't
 * seek, so every block read would reopen it and skip from byte 0; a local
 * file can. Hashing and reading this same copy also guarantees they see the
 * same bytes.
 */
async function copyOf(path: string): Promise<string> {
  // shortcut: Rely on OS cache eviction for webdrop-send-* files left by
  // force-killed sessions. Add a startup sweep if they become a problem.
  const copy = `${RNFS.CachesDirectoryPath}/webdrop-send-${scratch++}`;
  try {
    await RNFS.copyFile(path, copy);
  } catch (err) {
    await RNFS.unlink(copy).catch(() => {});
    throw err;
  }
  return copy;
}

/**
 * A picked file, ready to send: hashed natively up front, then read a block
 * at a time as it is sent, so it never has to fit in memory.
 */
export async function sendable(file: PickedFile): Promise<OutgoingFile> {
  const picked = pathOf(file);
  const copy = picked.startsWith('content://')
    ? await copyOf(picked)
    : undefined;
  const path = copy ?? picked;
  try {
    const statSize = Number((await RNFS.stat(path)).size);
    return {
      name: file.name,
      mime: file.mime,
      size: Number.isFinite(statSize) ? statSize : file.size,
      read: async (start, end) =>
        toBytes(await RNFS.read(path, end - start, start, 'base64')),
      sha256: await RNFS.hash(path, 'sha256'),
      ...(copy && {
        cleanup: () => {
          RNFS.unlink(copy).catch(() => {});
        },
      }),
    };
  } catch (e) {
    // Nothing will send it: don't leave the copy in the cache.
    if (copy) RNFS.unlink(copy).catch(() => {});
    throw e;
  }
}

export async function sendableAll(
  files: PickedFile[],
): Promise<OutgoingFile[]> {
  const results = await Promise.allSettled(files.map(sendable));
  const failed = results.find(r => r.status === 'rejected');
  const fulfilled = results.filter(r => r.status === 'fulfilled');
  if (failed) {
    for (const r of fulfilled) r.value.cleanup?.();
    throw failed.reason;
  }
  return fulfilled.map(r => r.value);
}
