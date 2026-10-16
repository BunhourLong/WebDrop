// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { Peer } from '@webdrop/shared';
import type { Storage } from '../src/storage';
import { TRUSTED_KEY, trustPeer } from '../src/trusted';
import { useTrustedPeers } from '../src/useTrustedPeers';

afterEach(cleanup);

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getString: k => map.get(k),
    set: (k, v) => void map.set(k, v),
    delete: k => void map.delete(k),
    clearAll: () => map.clear(),
  };
}

const peer = (deviceUuid: string): Peer => ({
  id: deviceUuid,
  deviceUuid,
  label: 'Pixel',
  platform: 'android',
  clientKind: 'Android app',
  joinedAt: 0,
});

test('lists trusted peers live and forgets one, telling the hooks', () => {
  const storage = memoryStorage();
  trustPeer(storage, peer('u1'), 1);
  const hooks = { onForgotten: vi.fn() };
  const { result } = renderHook(() => useTrustedPeers(storage, hooks));
  expect(Object.keys(result.current.trusted)).toEqual(['u1']);

  // A pairing made elsewhere (Home) shows without a remount.
  act(() => void trustPeer(storage, peer('u2'), 2));
  expect(Object.keys(result.current.trusted).sort()).toEqual(['u1', 'u2']);

  act(() => result.current.forget('u1'));
  expect(Object.keys(result.current.trusted)).toEqual(['u2']);
  expect(Object.keys(JSON.parse(storage.getString(TRUSTED_KEY)!))).toEqual([
    'u2',
  ]);
  expect(hooks.onForgotten).toHaveBeenCalledWith('u1');
});
