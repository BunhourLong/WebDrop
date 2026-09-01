/**
 * Android storage — backed by MMKV.
 *
 * Stub — install with:
 *   npm i -w @webdrop/app react-native-mmkv
 * then re-run the Android build (native module, needs linking).
 *
 *   import { MMKV } from 'react-native-mmkv';
 *   const mmkv = new MMKV({ id: 'webdrop' });
 */
import type { Storage } from './storage';

export const storage: Storage = {
  getString: () => {
    throw new Error('storage.native: not implemented');
  },
  set: () => {
    throw new Error('storage.native: not implemented');
  },
  delete: () => {
    throw new Error('storage.native: not implemented');
  },
  clearAll: () => {
    throw new Error('storage.native: not implemented');
  },
};
