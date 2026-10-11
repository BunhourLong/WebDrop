// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SCHEMA_VERSION, type Peer, type RoomState } from '@webdrop/shared';
import {
  createSignallingClient,
  type SignallingClient,
} from './signaling.client';
import { useRoom, type Device } from './useRoom';

vi.mock('./signaling.client', () => ({ createSignallingClient: vi.fn() }));

const device: Device = {
  deviceUuid: '3b241101-e2bb-4255-8caf-4136c566a962',
  label: 'Laptop',
  platform: 'macos',
  clientKind: 'browser',
};
const peer: Peer = { ...device, id: 'a', joinedAt: 0 };

function fakeClient() {
  let onPeers = (_state: RoomState) => {};
  const client = {
    socket: {
      id: 'a',
      on: (_event: 'room:peers', handler: typeof onPeers) => {
        onPeers = handler;
      },
    },
    joinRoom: vi.fn().mockResolvedValue({}),
    rename: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn(),
    push: (peers: Peer[]) => act(() => onPeers({ roomKey: 'k', peers })),
  };
  vi.mocked(createSignallingClient).mockReturnValueOnce(
    client as unknown as SignallingClient,
  );
  return client;
}

beforeEach(() => vi.mocked(createSignallingClient).mockReset());
afterEach(cleanup);

test('joins with the device and lists the pushed peers', () => {
  const client = fakeClient();
  const { result } = renderHook(() => useRoom('http://test', device));

  expect(createSignallingClient).toHaveBeenCalledWith({ url: 'http://test' });
  expect(client.joinRoom).toHaveBeenCalledWith({
    schemaVersion: SCHEMA_VERSION,
    ...device,
  });
  expect(result.current.peers).toEqual([]);

  client.push([peer]);
  expect(result.current.peers).toEqual([peer]);
  expect(result.current.selfId).toBe('a');

  // A reconnect is a new socket; the next push carries its id.
  client.socket.id = 'b';
  client.push([{ ...peer, id: 'b' }]);
  expect(result.current.selfId).toBe('b');
});

test('shows a failed join until the next push', async () => {
  const client = fakeClient();
  client.joinRoom.mockRejectedValueOnce(new Error('timed out'));
  const { result } = renderHook(() => useRoom('http://test', device));

  await waitFor(() => expect(result.current.error).toBe('timed out'));
  client.push([peer]);
  expect(result.current.error).toBeUndefined();
});

test('renames through the client and shows a failure', async () => {
  const client = fakeClient();
  const { result } = renderHook(() => useRoom('http://test', device));

  act(() => result.current.rename('Desk'));
  expect(client.rename).toHaveBeenCalledWith('Desk');

  client.rename.mockRejectedValueOnce(new Error('BAD_REQUEST'));
  act(() => result.current.rename('x'));
  await waitFor(() => expect(result.current.error).toBe('BAD_REQUEST'));
});

test('disconnects on unmount, and a late rename is a no-op', () => {
  const client = fakeClient();
  const { result, unmount } = renderHook(() => useRoom('http://test', device));
  const { rename } = result.current;

  unmount();
  expect(client.disconnect).toHaveBeenCalledTimes(1);
  rename('Desk');
  expect(client.rename).not.toHaveBeenCalled();
});

test('ignores the join of an effect that was already cleaned up', async () => {
  const first = fakeClient();
  let reject = (_e: Error) => {};
  first.joinRoom.mockReturnValueOnce(new Promise((_, r) => (reject = r)));
  const second = fakeClient();

  // StrictMode mounts, cleans up and mounts again.
  const { result } = renderHook(() => useRoom('http://test', device), {
    reactStrictMode: true,
  });
  expect(first.disconnect).toHaveBeenCalledTimes(1);
  expect(second.disconnect).not.toHaveBeenCalled();

  await act(async () => reject(new Error('socket has been disconnected')));
  expect(result.current.error).toBeUndefined();
  act(() => result.current.rename('Desk'));
  expect(second.rename).toHaveBeenCalledWith('Desk');
  expect(first.rename).not.toHaveBeenCalled();
});
