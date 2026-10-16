/**
 * Web storage — backed by window.localStorage. Synchronous and memory-backed by
 * the browser, so it's the fastest fit for small keys; no dependency needed.
 *
 * localStorage can throw (blocked site data, private mode, quota). Then the
 * value is kept in memory instead, so this tab keeps one identity until it
 * closes rather than crashing.
 */
import type { Storage } from '@webdrop/client';

const memory = new Map<string, string>();
let warned = false;

function tryLocal(run: () => void): boolean {
  try {
    run();
    return true;
  } catch (error) {
    if (!warned) console.warn('storage: localStorage unavailable', error);
    warned = true;
    return false;
  }
}

export const storage: Storage = {
  getString: key => {
    if (memory.has(key)) return memory.get(key);
    let value: string | undefined;
    tryLocal(() => {
      value = localStorage.getItem(key) ?? undefined;
    });
    return value;
  },
  set: (key, value) => {
    if (tryLocal(() => localStorage.setItem(key, value))) memory.delete(key);
    else memory.set(key, value);
  },
  delete: key => {
    memory.delete(key);
    tryLocal(() => localStorage.removeItem(key));
  },
  clearAll: () => {
    memory.clear();
    tryLocal(() => localStorage.clear());
  },
};
