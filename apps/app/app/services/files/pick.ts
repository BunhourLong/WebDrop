/**
 * Picking files to send. The picker (import mode) copies each choice into the
 * app's cache, so a `file://` uri can be read back whole when it is sent.
 */
import {
  errorCodes,
  isErrorWithCode,
  pick,
} from '@react-native-documents/picker';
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

let scratch = 0;

/** SHA-256 (hex) by native code: the JS hash is too slow on Hermes. */
export async function hashPicked(file: PickedFile): Promise<string> {
  if (file.uri.startsWith('content://')) {
    // RNFS.hash opens java.io.File directly and rejects Android content:// URIs.
    const path = `${RNFS.CachesDirectoryPath}/webdrop-pick-hash-${scratch++}`;
    await RNFS.copyFile(file.uri, path);
    try {
      return await RNFS.hash(path, 'sha256');
    } finally {
      RNFS.unlink(path).catch(() => {});
    }
  }
  const path = file.uri.startsWith('file://')
    ? decodeURIComponent(file.uri.slice(7))
    : file.uri;
  return RNFS.hash(path, 'sha256');
}

// Base64 characters per piece: 4 per 3 bytes, so each piece decodes alone.
const PIECE = 4 * 1024 * 1024;

// Decoded a piece at a time, yielding between pieces: 50 MB in one go blocks
// JS past the signalling heartbeat (2 s + 2 s), the server drops this device
// and the offer that follows is refused. (RNFS.read would read in pieces, but
// its NSInteger arguments fail under the new architecture.)
// shortcut: still the whole file in memory; stream from disk if big files
// run out of memory.
export async function readPicked(file: PickedFile): Promise<ArrayBuffer> {
  const base64 = await RNFS.readFile(file.uri, 'base64');
  const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array((base64.length / 4) * 3 - pad);
  for (let at = 0, out = 0; at < base64.length; at += PIECE) {
    const binary = atob(base64.slice(at, at + PIECE));
    for (let i = 0; i < binary.length; i++) bytes[out++] = binary.charCodeAt(i);
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return bytes.buffer;
}
