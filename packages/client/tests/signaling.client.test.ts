import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SCHEMA_VERSION } from '@webdrop/shared';
import {
  createSignallingClient,
  JOIN_RETRIES,
  JOIN_RETRY_MS,
  SignallingError,
} from '../src/signaling.client';

// vi.mock is hoisted above the imports, so its socket must be too.
const { mockHandlers, mockSocket } = vi.hoisted(() => {
  const mockHandlers: Record<string, () => void> = {};
  const mockSocket = {
    id: 'socket-a',
    on: (event: string, handler: () => void) => {
      mockHandlers[event] = handler;
    },
    timeout: vi.fn(),
    emitWithAck: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  return { mockHandlers, mockSocket };
});
vi.mock('socket.io-client', () => ({ io: () => mockSocket }));

const join = {
  schemaVersion: SCHEMA_VERSION,
  deviceUuid: '3b241101-e2bb-4255-8caf-4136c566a962',
  label: 'Pixel',
  platform: 'android',
  clientKind: 'Android app',
} as const;

beforeEach(() => {
  mockSocket.id = 'socket-a';
  mockSocket.timeout.mockClear().mockReturnValue(mockSocket);
  mockSocket.emitWithAck.mockReset();
  mockSocket.emitWithAck.mockResolvedValue({ ok: true, data: null });
});

test('shares and refreshes TURN credentials per socket', async () => {
  vi.useFakeTimers();
  const client = createSignallingClient({ url: 'http://test' });
  const iceServers = [
    { urls: ['turn:relay.test'], username: 'temporary', credential: 'token' },
  ];
  mockSocket.emitWithAck.mockImplementation(async () => ({
    ok: true,
    data: { iceServers, expiresAt: Date.now() + 60_000 },
  }));

  const first = client.getTurnIceServers();
  expect(client.getTurnIceServers()).toBe(first);
  await expect(first).resolves.toEqual(iceServers);
  await expect(client.getTurnIceServers()).resolves.toEqual(iceServers);
  expect(mockSocket.emitWithAck).toHaveBeenCalledExactlyOnceWith(
    'turn:credentials',
  );

  await vi.advanceTimersByTimeAsync(44_999);
  await expect(client.getTurnIceServers()).resolves.toEqual(iceServers);
  expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(1);
  await expect(client.getTurnIceServers()).resolves.toEqual(iceServers);
  expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2);
  mockSocket.id = 'socket-b';
  await expect(client.getTurnIceServers()).resolves.toEqual(iceServers);
  expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(3);
});

test('gives the TURN credential acknowledgement a 3-second timeout', async () => {
  const client = createSignallingClient({ url: 'http://test' });

  await client.getTurnIceServers();

  expect(mockSocket.timeout).toHaveBeenCalledExactlyOnceWith(3_000);
});

test('continues without TURN when the signalling server cannot issue credentials', async () => {
  const client = createSignallingClient({ url: 'http://test' });
  mockSocket.emitWithAck.mockRejectedValueOnce(new Error('timeout'));
  await expect(client.getTurnIceServers()).resolves.toEqual([]);
  mockSocket.emitWithAck.mockResolvedValueOnce({
    ok: false,
    error: { code: 'NOT_IN_ROOM', message: 'Join a room first' },
  });
  await expect(client.getTurnIceServers()).resolves.toEqual([]);
});

test('unwraps ok acks and throws the code of failed ones', async () => {
  const client = createSignallingClient({ url: 'http://test' });
  const joined = { roomKey: 'k', peers: [], self: {} };
  mockSocket.emitWithAck.mockResolvedValueOnce({ ok: true, data: joined });
  await expect(client.joinRoom(join)).resolves.toBe(joined);

  mockSocket.emitWithAck.mockResolvedValueOnce({
    ok: false,
    error: { code: 'PIN_INVALID', message: 'nope', attemptsLeft: 3 },
  });
  const failed = client.redeemPin({ from: 'a', pin: '1234' });
  await expect(failed).rejects.toBeInstanceOf(SignallingError);
  await expect(failed).rejects.toMatchObject({
    code: 'PIN_INVALID',
    attemptsLeft: 3,
  });
});

test('re-joins with the latest label on connect, until it leaves', async () => {
  const client = createSignallingClient({ url: 'http://test' });
  mockHandlers.connect();
  expect(mockSocket.emitWithAck).not.toHaveBeenCalled();

  await client.joinRoom(join);
  await client.rename('Tablet');
  mockSocket.emitWithAck.mockClear();
  mockHandlers.connect();
  expect(mockSocket.emitWithAck).toHaveBeenCalledWith('room:join', {
    ...join,
    label: 'Tablet',
  });

  await client.leaveRoom();
  mockSocket.emitWithAck.mockClear();
  mockHandlers.connect();
  expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
});

const inUse = {
  ok: false,
  error: { code: 'DEVICE_IN_USE', message: 'already connected' },
};

afterEach(() => {
  vi.useRealTimers();
});

test('retries a join while our old socket is still listed', async () => {
  vi.useFakeTimers();
  const client = createSignallingClient({ url: 'http://test' });
  const joined = { roomKey: 'k', peers: [], self: {} };
  mockSocket.emitWithAck
    .mockResolvedValueOnce(inUse)
    .mockResolvedValueOnce(inUse)
    .mockResolvedValueOnce({ ok: true, data: joined });

  const result = client.joinRoom(join);
  await vi.advanceTimersByTimeAsync(2 * JOIN_RETRY_MS);
  await expect(result).resolves.toBe(joined);
  expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(3);
});

test('gives up with DEVICE_IN_USE after JOIN_RETRIES', async () => {
  vi.useFakeTimers();
  const client = createSignallingClient({ url: 'http://test' });
  mockSocket.emitWithAck.mockResolvedValue(inUse);

  const result = client.joinRoom(join);
  const settled = expect(result).rejects.toMatchObject({
    code: 'DEVICE_IN_USE',
  });
  await vi.advanceTimersByTimeAsync(JOIN_RETRIES * JOIN_RETRY_MS);
  await settled;
  expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(JOIN_RETRIES + 1);
});

test('stops retrying once disconnected; other errors never retry', async () => {
  vi.useFakeTimers();
  const client = createSignallingClient({ url: 'http://test' });
  mockSocket.emitWithAck.mockResolvedValue(inUse);
  const result = client.joinRoom(join);
  const settled = expect(result).rejects.toMatchObject({
    code: 'DEVICE_IN_USE',
  });
  await vi.advanceTimersByTimeAsync(0);
  client.disconnect();
  await vi.advanceTimersByTimeAsync(JOIN_RETRY_MS);
  await settled;
  expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2);

  client.connect();
  mockSocket.emitWithAck.mockReset();
  mockSocket.emitWithAck.mockResolvedValue({
    ok: false,
    error: { code: 'ROOM_FULL', message: 'full' },
  });
  await expect(client.joinRoom(join)).rejects.toMatchObject({
    code: 'ROOM_FULL',
  });
  expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1);
});
