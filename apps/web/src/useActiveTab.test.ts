import { StrictMode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { useActiveTab } from './useActiveTab';

/**
 * One exclusive lock shared by every "tab" (hook) in the test. Like the real
 * API, callbacks run after `request` returns.
 */
function fakeLocks() {
  let busy = false;
  const waiting: (() => void)[] = [];
  type Callback = (lock: object | null) => unknown;
  const grant = async (callback: Callback) => {
    busy = true;
    try {
      await Promise.resolve();
      return await callback({});
    } finally {
      busy = false;
      waiting.shift()?.();
    }
  };
  return {
    request(_name: string, ...args: unknown[]) {
      const callback = args.at(-1) as Callback;
      const options = (args.length > 1 ? args[0] : {}) as {
        ifAvailable?: boolean;
      };
      if (!busy) return grant(callback);
      if (options.ifAvailable) return Promise.resolve(null).then(callback);
      return new Promise(resolve =>
        waiting.push(() => resolve(grant(callback))),
      );
    },
  };
}

beforeEach(() => {
  Object.defineProperty(navigator, 'locks', {
    value: fakeLocks(),
    configurable: true,
  });
});

afterEach(() => {
  delete (navigator as { locks?: unknown }).locks;
});

test('the first tab is active', async () => {
  const { result } = renderHook(() => useActiveTab());
  await waitFor(() => expect(result.current).toBe(true));
});

test('a second tab waits, then takes over when the first closes', async () => {
  const first = renderHook(() => useActiveTab());
  await waitFor(() => expect(first.result.current).toBe(true));

  const second = renderHook(() => useActiveTab());
  await waitFor(() => expect(second.result.current).toBe(false));

  first.unmount();
  await waitFor(() => expect(second.result.current).toBe(true));
});

test('StrictMode remount keeps the lock', async () => {
  const { result } = renderHook(() => useActiveTab(), { wrapper: StrictMode });
  await waitFor(() => expect(result.current).toBe(true));
});

test('without the Web Locks API (plain http) every tab is active', () => {
  delete (navigator as { locks?: unknown }).locks;
  const { result } = renderHook(() => useActiveTab());
  expect(result.current).toBe(true);
});
