/**
 * Key-value storage contract. Metro resolves `./storage` to storage.native.ts
 * on android and storage.web.ts on web.
 */
export interface Storage {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
  clearAll(): void;
}

export const storage: Storage = {
  getString: () => {
    throw new Error('storage: no platform implementation resolved');
  },
  set: () => {
    throw new Error('storage: no platform implementation resolved');
  },
  delete: () => {
    throw new Error('storage: no platform implementation resolved');
  },
  clearAll: () => {
    throw new Error('storage: no platform implementation resolved');
  },
};
