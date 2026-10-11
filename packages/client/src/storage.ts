/**
 * Key-value storage contract. apps/app implements it with MMKV, apps/web with
 * localStorage.
 */
export interface Storage {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
  clearAll(): void;
}
