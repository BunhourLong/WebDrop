/**
 * Web storage — backed by window.localStorage. No dependency needed.
 *
 * Stub.
 */
import type { Storage } from './storage';

export const storage: Storage = {
  getString: () => {
    throw new Error('storage.web: not implemented');
  },
  set: () => {
    throw new Error('storage.web: not implemented');
  },
  delete: () => {
    throw new Error('storage.web: not implemented');
  },
  clearAll: () => {
    throw new Error('storage.web: not implemented');
  },
};
