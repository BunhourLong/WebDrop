/**
 * Android + iOS storage — backed by MMKV (v4, Nitro). Synchronous, so boot can
 * read it before the first render. Native: rebuild after installing.
 */
import { createMMKV } from 'react-native-mmkv';
import type { Storage } from '@webdrop/client';

const mmkv = createMMKV({ id: 'webdrop' });

export const storage: Storage = {
  getString: key => mmkv.getString(key),
  set: (key, value) => mmkv.set(key, value),
  delete: key => {
    mmkv.remove(key);
  },
  clearAll: () => mmkv.clearAll(),
};
