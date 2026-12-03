// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  SCHEMA_VERSION,
  type Peer,
  type ServerToClientEvents,
} from '@webdrop/shared';
import { pairDoc } from '@webdrop/shared/firestore';
import { createCloud } from '../src/cloud';
import {
  createSignallingClient,
  SignallingError,
  type SignallingClient,
} from '../src/signaling.client';
import { loadDevice } from '../src/device';
import { loadHistory } from '../src/history';
import type { Storage } from '../src/storage';
import { TRUSTED_KEY, removeTrusted } from '../src/trusted';
import { useRoom, type Device } from '../src/useRoom';
import { FakeAuth, FakeStore } from './cloud/fakes';

vi.mock('../src/signaling.client', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/signaling.client')>()),
  createSignallingClient: vi.fn(),
}));

const device: Device = {
  deviceUuid: '3b241101-e2bb-4255-8caf-4136c566a962',
  label: 'Laptop',
  platform: 'macos',
  clientKind: 'browser',
};
const peer: Peer = { ...device, id: 'a', joinedAt: 0 };

type Push = <E extends keyof ServerToClientEvents>(
  event: E,
  ...args: Parameters<ServerToClientEvents[E]>
) => void;

function fakeClient() {
  const handlers: Record<string, (payload: unknown) => void> = {};
  const emit: Push = (event, ...args) => act(() => handlers[event](args[0]));
  const client = {
    socket: {
      id: 'a',
      connected: true,
      connect: vi.fn(),
      on: (event: string, handler: (payload: unknown) => void) => {
        handlers[event] = handler;
      },
    },
    joinRoom: vi.fn().mockResolvedValue({}),
    rename: vi.fn().mockResolvedValue(undefined),
    createPin: vi.fn(),
    redeemPin: vi.fn(),
    cancelPairing: vi.fn().mockResolvedValue(undefined),
    forgetPairing: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn(),
    emit,
    push: (peers: Peer[]) => emit('room:peers', { roomKey: 'k', peers }),
  };
  vi.mocked(createSignallingClient).mockReturnValueOnce(
    client as unknown as SignallingClient,
  );
  return client;
}

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getString: key => map.get(key),
    set: (key, value) => void map.set(key, value),
    delete: key => void map.delete(key),
    clearAll: () => map.clear(),
  };
}

let storage: Storage;
beforeEach(() => {
  vi.mocked(createSignallingClient).mockReset();
  storage = memoryStorage();
});
afterEach(cleanup);

test('joins with the device and lists the pushed peers', () => {
  const client = fakeClient();
  const { result } = renderHook(() => useRoom('http://test', device, storage));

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

test('refresh re-joins the room and reconnects a dropped socket', async () => {
  const client = fakeClient();
  const { result } = renderHook(() => useRoom('http://test', device, storage));
  expect(client.joinRoom).toHaveBeenCalledTimes(1);

  await act(() => result.current.refresh());
  expect(client.joinRoom).toHaveBeenCalledTimes(2);
  expect(client.joinRoom).toHaveBeenLastCalledWith({
    schemaVersion: SCHEMA_VERSION,
    ...device,
  });

  client.socket.connected = false;
  await act(() => result.current.refresh());
  expect(client.socket.connect).toHaveBeenCalledOnce();
  expect(client.joinRoom).toHaveBeenCalledTimes(3);
});

test('shows a failed join until the next push', async () => {
  const client = fakeClient();
  client.joinRoom.mockRejectedValueOnce(new Error('timed out'));
  const { result } = renderHook(() => useRoom('http://test', device, storage));

  await waitFor(() => expect(result.current.error).toBe('timed out'));
  client.push([peer]);
  expect(result.current.error).toBeUndefined();
});

test('renames through the client, saves the label, shows a failure', async () => {
  const client = fakeClient();
  loadDevice(storage, device);
  const { result } = renderHook(() => useRoom('http://test', device, storage));

  act(() => result.current.rename('Desk'));
  expect(client.rename).toHaveBeenCalledWith('Desk');
  await waitFor(() => expect(loadDevice(storage, device).label).toBe('Desk'));

  client.rename.mockRejectedValueOnce(new Error('BAD_REQUEST'));
  act(() => result.current.rename('x'));
  await waitFor(() => expect(result.current.error).toBe('BAD_REQUEST'));
  expect(loadDevice(storage, device).label).toBe('Desk');
});

test('a refresh after a rename on a dropped socket re-joins with the new label', async () => {
  const client = fakeClient();
  loadDevice(storage, device);
  const { result } = renderHook(() => useRoom('http://test', device, storage));

  act(() => result.current.rename('New Name'));
  await waitFor(() =>
    expect(loadDevice(storage, device).label).toBe('New Name'),
  );

  client.socket.connected = false;
  await act(() => result.current.refresh());
  expect(client.socket.connect).toHaveBeenCalledOnce();
  expect(client.joinRoom).toHaveBeenLastCalledWith({
    schemaVersion: SCHEMA_VERSION,
    ...device,
    label: 'New Name',
  });
});

test('disconnects on unmount, and a late rename is a no-op', () => {
  const client = fakeClient();
  const { result, unmount } = renderHook(() =>
    useRoom('http://test', device, storage),
  );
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
  const { result } = renderHook(() => useRoom('http://test', device, storage), {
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

const other: Peer = {
  ...peer,
  id: 'b',
  deviceUuid: '9f1c2e3d-4b5a-4c6d-8e7f-0a1b2c3d4e5f',
  label: 'Pixel',
  platform: 'android',
};

test('sender: shows the issued PIN, then saves the peer once paired', async () => {
  const client = fakeClient();
  client.createPin.mockResolvedValueOnce({ pin: '0420', expiresAt: 9 });
  const { result } = renderHook(() => useRoom('http://test', device, storage));
  client.push([peer, other]);

  await act(async () => result.current.pair('b'));
  expect(client.createPin).toHaveBeenCalledWith({ to: 'b' });
  expect(result.current.pairing).toEqual({
    step: 'showing',
    peer: 'b',
    pin: '0420',
    expiresAt: 9,
  });

  client.emit('pairing:paired', { peer: 'b' });
  expect(result.current.pairing).toEqual({ step: 'paired', peer: 'b' });
  expect(result.current.trusted[other.deviceUuid]).toMatchObject({
    label: 'Pixel',
    platform: 'android',
  });
  expect(JSON.parse(storage.getString(TRUSTED_KEY)!)).toEqual(
    result.current.trusted,
  );

  // A late failure can't undo the match.
  client.emit('pairing:failed', { peer: 'b', reason: 'left' });
  expect(result.current.pairing?.step).toBe('paired');
});

test('trusted peers survive a remount', () => {
  storage.set(TRUSTED_KEY, JSON.stringify({ x: { label: 'Old' } }));
  fakeClient();
  const { result } = renderHook(() => useRoom('http://test', device, storage));
  expect(result.current.trusted).toEqual({ x: { label: 'Old' } });
});

test('receiver: a request asks for the PIN; wrong tries count down', async () => {
  const client = fakeClient();
  const { result } = renderHook(() => useRoom('http://test', device, storage));

  client.emit('pairing:request', { from: 'b' });
  expect(result.current.pairing).toEqual({ step: 'entering', peer: 'b' });

  const wrong = (left: number) =>
    new SignallingError('PIN_INVALID', 'nope', left);
  client.redeemPin.mockRejectedValueOnce(wrong(4));
  await act(async () => result.current.redeemPin('b', '1111'));
  expect(client.redeemPin).toHaveBeenCalledWith({ from: 'b', pin: '1111' });
  expect(result.current.pairing).toEqual({
    step: 'entering',
    peer: 'b',
    attemptsLeft: 4,
  });

  client.redeemPin.mockRejectedValueOnce(wrong(0));
  await act(async () => result.current.redeemPin('b', '2222'));
  expect(result.current.pairing).toEqual({
    step: 'failed',
    peer: 'b',
    reason: 'attempts',
  });
});

test('receiver: an expired PIN fails; other errors only show', async () => {
  const client = fakeClient();
  const { result } = renderHook(() => useRoom('http://test', device, storage));
  client.emit('pairing:request', { from: 'b' });

  client.redeemPin.mockRejectedValueOnce(new Error('timed out'));
  await act(async () => result.current.redeemPin('b', '1111'));
  expect(result.current.error).toBe('timed out');
  expect(result.current.pairing?.step).toBe('entering');

  client.redeemPin.mockRejectedValueOnce(
    new SignallingError('PIN_EXPIRED', 'late'),
  );
  await act(async () => result.current.redeemPin('b', '1111'));
  expect(result.current.pairing).toEqual({
    step: 'failed',
    peer: 'b',
    reason: 'expired',
  });
});

test('a failure only ends the pairing it is about', () => {
  const client = fakeClient();
  const { result } = renderHook(() => useRoom('http://test', device, storage));
  client.emit('pairing:request', { from: 'b' });

  client.emit('pairing:failed', { peer: 'c', reason: 'cancelled' });
  expect(result.current.pairing?.step).toBe('entering');
  client.emit('pairing:failed', { peer: 'b', reason: 'cancelled' });
  expect(result.current.pairing).toEqual({
    step: 'failed',
    peer: 'b',
    reason: 'cancelled',
  });
});

test('closing clears the pairing and tells the server', () => {
  const client = fakeClient();
  const { result } = renderHook(() => useRoom('http://test', device, storage));
  client.emit('pairing:request', { from: 'b' });

  act(() => result.current.closePairing('b'));
  expect(client.cancelPairing).toHaveBeenCalledWith({ peer: 'b' });
  expect(result.current.pairing).toBeUndefined();
});

test('logs each pairing once, when it ends, even after the peer left', async () => {
  const client = fakeClient();
  client.createPin.mockResolvedValueOnce({ pin: '0420', expiresAt: 9 });
  const { result } = renderHook(() => useRoom('http://test', device, storage));
  client.push([peer, other]);
  const outcomes = () =>
    loadHistory(storage).map(e => [
      e.label,
      e.kind === 'pairing' ? e.role : e.direction,
      e.outcome,
    ]);

  // Receiver: a wrong try isn't an end; declining is.
  client.emit('pairing:request', { from: 'b' });
  client.redeemPin.mockRejectedValueOnce(
    new SignallingError('PIN_INVALID', 'nope', 4),
  );
  await act(async () => result.current.redeemPin('b', '1111'));
  expect(outcomes()).toEqual([]);
  act(() => result.current.closePairing('b'));
  expect(outcomes()).toEqual([['Pixel', 'receiver', 'closed']]);

  // Sender: paired is logged, dismissing the result is not.
  await act(async () => result.current.pair('b'));
  client.emit('pairing:paired', { peer: 'b' });
  act(() => result.current.closePairing('b'));
  expect(outcomes()[0]).toEqual(['Pixel', 'sender', 'paired']);
  expect(loadHistory(storage)[0].deviceUuid).toBe(other.deviceUuid);

  // The peer is gone from the room before its failure lands.
  client.emit('pairing:request', { from: 'b' });
  client.push([peer]);
  client.emit('pairing:failed', { peer: 'b', reason: 'left' });
  expect(outcomes()).toEqual([
    ['Pixel', 'receiver', 'left'],
    ['Pixel', 'sender', 'paired'],
    ['Pixel', 'receiver', 'closed'],
  ]);
});

test('tells the hooks about a new trusted peer and a saved rename', async () => {
  const client = fakeClient();
  const hooks = { onTrusted: vi.fn(), onRenamed: vi.fn() };
  const { result } = renderHook(() =>
    useRoom('http://test', device, storage, hooks),
  );
  client.push([peer, other]);

  client.emit('pairing:paired', { peer: 'b' });
  expect(hooks.onTrusted).toHaveBeenCalledWith(
    other.deviceUuid,
    result.current.trusted[other.deviceUuid],
  );

  act(() => result.current.rename('Desk'));
  await waitFor(() => expect(hooks.onRenamed).toHaveBeenCalledWith('Desk'));
  client.rename.mockRejectedValueOnce(new Error('BAD_REQUEST'));
  act(() => result.current.rename('x'));
  await waitFor(() => expect(result.current.error).toBe('BAD_REQUEST'));
  expect(hooks.onRenamed).toHaveBeenCalledTimes(1);
});

test('a failed or declined pairing is saved locally but never uploaded', async () => {
  const client = fakeClient();
  const self = loadDevice(storage, device); // this install's own UUID
  const store = new FakeStore();
  const auth = new FakeAuth();
  auth.user = {
    uid: 'anon-1',
    email: null,
    displayName: null,
    photoURL: null,
    isAnonymous: true,
  };
  const cloud = createCloud({
    store,
    auth,
    storage,
    isOnline: () => true,
    log: () => {},
  });
  const { result } = renderHook(() =>
    useRoom('http://test', device, storage, cloud.roomHooks),
  );
  client.push([peer, other]);

  client.emit('pairing:request', { from: 'b' });
  act(() => result.current.closePairing('b'));

  const [entry] = loadHistory(storage);
  expect(entry).toMatchObject({ kind: 'pairing', outcome: 'closed' });
  expect(entry.id).toMatch(/^[0-9a-f-]{36}$/);
  // A declined attempt stays local; only a successful pairing is uploaded.
  await new Promise(r => setTimeout(r, 0));
  expect(
    store.docs.has(pairDoc('anon-1', self.deviceUuid, other.deviceUuid)),
  ).toBe(false);
  expect([...store.docs.keys()].some(k => k.includes('/pairings/'))).toBe(
    false,
  );
});

test('a trusted peer gets no PIN; forgetting it brings the PIN back', async () => {
  const client = fakeClient();
  client.createPin.mockResolvedValue({ pin: '0420', expiresAt: 9 });
  const hooks = { onForgotten: vi.fn() };
  const { result } = renderHook(() =>
    useRoom('http://test', device, storage, hooks),
  );
  client.push([peer, other]);
  await act(async () => result.current.pair('b'));
  client.emit('pairing:paired', { peer: 'b' });
  act(() => result.current.closePairing('b'));
  client.createPin.mockClear();

  await act(async () => result.current.pair('b'));
  expect(client.createPin).not.toHaveBeenCalled();
  expect(result.current.pairing).toBeUndefined();

  act(() => result.current.forget(other.deviceUuid));
  expect(result.current.trusted).toEqual({});
  expect(JSON.parse(storage.getString(TRUSTED_KEY)!)).toEqual({});
  expect(hooks.onForgotten).toHaveBeenCalledWith(other.deviceUuid);

  await act(async () => result.current.pair('b'));
  expect(client.createPin).toHaveBeenCalledWith({ to: 'b' });
});

test('markUsed updates lastUsedAt and reports it; strangers are ignored', () => {
  const saved = {
    label: 'Pixel',
    platform: 'android',
    pairedAt: 1,
    lastUsedAt: 1,
  } as const;
  storage.set(TRUSTED_KEY, JSON.stringify({ [other.deviceUuid]: saved }));
  fakeClient();
  const hooks = { onTrusted: vi.fn() };
  const { result } = renderHook(() =>
    useRoom('http://test', device, storage, hooks),
  );

  act(() => result.current.markUsed(other.deviceUuid));
  const used = result.current.trusted[other.deviceUuid];
  expect(used.pairedAt).toBe(1);
  expect(used.lastUsedAt).toBeGreaterThan(1);
  expect(hooks.onTrusted).toHaveBeenCalledWith(other.deviceUuid, used);

  act(() => result.current.markUsed('stranger'));
  expect(hooks.onTrusted).toHaveBeenCalledTimes(1);
  expect(result.current.trusted).not.toHaveProperty('stranger');
});

test('forgetting a peer deletes its pair from the cloud', async () => {
  const client = fakeClient();
  const self = loadDevice(storage, device);
  const store = new FakeStore();
  const auth = new FakeAuth();
  auth.user = {
    uid: 'anon-1',
    email: null,
    displayName: null,
    photoURL: null,
    isAnonymous: true,
  };
  const cloud = createCloud({
    store,
    auth,
    storage,
    isOnline: () => true,
    log: () => {},
  });
  const { result } = renderHook(() =>
    useRoom('http://test', device, storage, cloud.roomHooks),
  );
  client.push([peer, other]);
  client.emit('pairing:paired', { peer: 'b' });
  const path = pairDoc('anon-1', self.deviceUuid, other.deviceUuid);
  await waitFor(() => expect(store.docs.has(path)).toBe(true));

  act(() => result.current.forget(other.deviceUuid));
  await waitFor(() => expect(store.docs.has(path)).toBe(false));
});

test('a removal made on another screen (Settings) shows on Home', () => {
  const client = fakeClient();
  const { result } = renderHook(() => useRoom('http://test', device, storage));
  client.push([peer, other]);
  client.emit('pairing:paired', { peer: 'b' });
  expect(result.current.trusted).toHaveProperty(other.deviceUuid);

  act(() => void removeTrusted(storage, other.deviceUuid));
  expect(result.current.trusted).toEqual({});
});

test('a removal, here or on another screen, tells that device if online', () => {
  const client = fakeClient();
  const { result } = renderHook(() => useRoom('http://test', device, storage));
  client.push([peer, other]);
  client.emit('pairing:paired', { peer: 'b' });
  client.forgetPairing.mockClear();

  act(() => result.current.forget(other.deviceUuid));
  expect(client.forgetPairing).toHaveBeenCalledExactlyOnceWith({ peer: 'b' });

  // Offline (not in the room): nobody to tell.
  client.emit('pairing:paired', { peer: 'b' });
  client.push([peer]);
  client.forgetPairing.mockClear();
  act(() => void removeTrusted(storage, other.deviceUuid));
  expect(client.forgetPairing).not.toHaveBeenCalled();
});

test('forgotten by the other device: drops it here and in the cloud', () => {
  const client = fakeClient();
  const hooks = { onForgotten: vi.fn() };
  const { result } = renderHook(() =>
    useRoom('http://test', device, storage, hooks),
  );
  client.push([peer, other]);
  client.emit('pairing:paired', { peer: 'b' });
  client.forgetPairing.mockClear();

  client.emit('pairing:forgotten', { peer: 'b' });
  expect(result.current.trusted).toEqual({});
  expect(hooks.onForgotten).toHaveBeenCalledWith(other.deviceUuid);
  // It already knows: no echo back.
  expect(client.forgetPairing).not.toHaveBeenCalled();
});

test('a device in the room we do not trust is told once, so it drops us', () => {
  // Removed while it was away (web Settings is outside the room).
  const client = fakeClient();
  renderHook(() => useRoom('http://test', device, storage));
  client.push([peer, other]);
  expect(client.forgetPairing).toHaveBeenCalledExactlyOnceWith({ peer: 'b' });

  client.push([peer, other]);
  expect(client.forgetPairing).toHaveBeenCalledTimes(1);

  // Back with a new socket: told again.
  client.push([peer, { ...other, id: 'b2' }]);
  expect(client.forgetPairing).toHaveBeenLastCalledWith({ peer: 'b2' });
  expect(client.forgetPairing).toHaveBeenCalledTimes(2);
});
