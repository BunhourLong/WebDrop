/**
 * Web storage — backed by window.localStorage. Synchronous and memory-backed by
 * the browser, so it's the fastest fit for small keys; no dependency needed.
 */
import type { Storage } from '@webdrop/client';

export const storage: Storage = {
  getString: key => localStorage.getItem(key) ?? undefined,
  set: (key, value) => localStorage.setItem(key, value),
  delete: key => localStorage.removeItem(key),
  clearAll: () => localStorage.clear(),
};
