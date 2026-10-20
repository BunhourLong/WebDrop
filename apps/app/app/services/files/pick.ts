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

// ponytail: the whole file goes through one base64 string (RNFS reads
// strings only), the mirror of save.ts; chunk with RNFS.read if big files run
// out of memory.
export async function readPicked(file: PickedFile): Promise<ArrayBuffer> {
  const binary = atob(await RNFS.readFile(file.uri, 'base64'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
