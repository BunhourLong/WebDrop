import { beforeEach, expect, test, vi } from 'vitest';
import { SCHEMA_VERSION } from '@webdrop/shared';
import {
  createSignallingClient,
  SignallingError,
} from '../src/signaling.client';

// vi.mock is hoisted above the imports, so its socket must be too.
const { mockHandlers, mockSocket } = vi.hoisted(() => {
  const mockHandlers: Record<string, () => void> = {};
  const mockSocket = {
    on: (event: string, handler: () => void) => {
      mockHandlers[event] = handler;
    },
    timeout: () => mockSocket,
    emitWithAck: vi.fn(),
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
  mockSocket.emitWithAck.mockReset();
  mockSocket.emitWithAck.mockResolvedValue({ ok: true, data: null });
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
