/**
 * Web storage — backed by window.localStorage. No dependency needed.
 *
 * Stub.
 */
import type { Storage } from '@webdrop/client';

export const storage: Storage = {
  getString: () => {
    throw new Error('services/storage: not implemented');
  },
  set: () => {
    throw new Error('services/storage: not implemented');
  },
  delete: () => {
    throw new Error('services/storage: not implemented');
  },
  clearAll: () => {
    throw new Error('services/storage: not implemented');
  },
};
