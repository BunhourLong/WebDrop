/**
 * Picking files to send. The picker (import mode) copies each choice into the
 * app's cache, so a `file://` uri can be read back when it is sent.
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

/** SHA-256 (hex) by native code: the JS hash runs ~1 MB/s on Hermes. */
async function hashPicked(file: PickedFile): Promise<string> {
  const path = pathOf(file);
  if (!path.startsWith('content://')) return RNFS.hash(path, 'sha256');
  // RNFS.hash opens a java.io.File, which can't take content:// URIs.
  const copy = `${RNFS.CachesDirectoryPath}/webdrop-hash-${scratch++}`;
  await RNFS.copyFile(path, copy);
  try {
    return await RNFS.hash(copy, 'sha256');
  } finally {
    RNFS.unlink(copy).catch(() => {});
  }
}

/**
 * A picked file, ready to send: hashed natively up front, then read a block
 * at a time as it is sent, so it never has to fit in memory.
 */
export async function sendable(file: PickedFile): Promise<OutgoingFile> {
  const path = pathOf(file);
  return {
    name: file.name,
    mime: file.mime,
    size: file.size || Number((await RNFS.stat(path)).size),
    read: async (start, end) =>
      toBytes(await RNFS.read(path, end - start, start, 'base64')),
    sha256: await hashPicked(file),
  };
}
