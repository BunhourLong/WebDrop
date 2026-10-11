import { expect, test } from 'vitest';
import { storage } from './storage';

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
