import { afterEach, expect, test, vi } from 'vitest';
import { storage } from './storage';

afterEach(() => {
  vi.restoreAllMocks();
  storage.clearAll();
});

test('round-trips through localStorage; a missing key is undefined', () => {
  expect(storage.getString('k')).toBeUndefined();
  storage.set('k', 'v');
  expect(storage.getString('k')).toBe('v');
  storage.delete('k');
  expect(storage.getString('k')).toBeUndefined();
  storage.set('k', 'v');
  storage.clearAll();
  expect(storage.getString('k')).toBeUndefined();
});

test('a failing write (e.g. quota) is kept in memory instead', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  expect(() => storage.set('k', 'v')).not.toThrow();
  expect(storage.getString('k')).toBe('v');
  storage.delete('k');
  expect(storage.getString('k')).toBeUndefined();
});

test('blocked localStorage reads as empty, never throws', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const method of ['getItem', 'setItem', 'removeItem', 'clear'] as const) {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
  }
  expect(storage.getString('k')).toBeUndefined();
  storage.set('k', 'v');
  expect(storage.getString('k')).toBe('v');
  expect(() => storage.clearAll()).not.toThrow();
  expect(storage.getString('k')).toBeUndefined();
});
