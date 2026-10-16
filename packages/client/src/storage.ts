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

const isObject = (value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The JSON stored at `key`, or `fallback` if nothing is stored. A value that
 * doesn't parse or fails `valid` is deleted and reads as `fallback`, so one
 * corrupt key can't stop the app from starting.
 */
export function readJson<T>(
  storage: Storage,
  key: string,
  fallback: T,
  valid: (value: unknown) => boolean = isObject,
): T {
  const raw = storage.getString(key);
  if (raw === undefined) return fallback;
  try {
    const value: unknown = JSON.parse(raw);
    if (valid(value)) return value as T;
  } catch {
    // Not JSON: dropped below.
  }
  storage.delete(key);
  return fallback;
}
