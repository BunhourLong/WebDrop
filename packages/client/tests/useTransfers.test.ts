// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';
import type { Peer, TransferOffer } from '@webdrop/shared';
import type { RoomHooks } from '../src/cloud';
import { loadHistory } from '../src/history';
import type { Storage } from '../src/storage';
import { trustPeer } from '../src/trusted';
import {
  onIncomingTransfer,
  sendFiles,
  type IncomingTransfer,
} from '../src/transfer/controller';
import type { TransferEvents } from '../src/transfer/transfer';
import {
  historyOutcome,
  isEnded,
  useTransfers,
} from '../src/transfer/useTransfers';
import type { RoomLink } from '../src/useRoom';

vi.mock('../src/transfer/controller', () => ({
  sendFiles: vi.fn(),
  onIncomingTransfer: vi.fn(),
}));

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

const OFFER_ID = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const offer: TransferOffer = {
  offerId: OFFER_ID,
  files: [
    {
      fileId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      name: 'a.txt',
      size: 3,
      mime: 'text/plain',
    },
  ],
  totalBytes: 3,
  expiresAt: Date.now() + 60_000,
};
const pixel: Peer = {
  id: 'sock-b',
  deviceUuid: '9f1c2e3d-4b5a-4c6d-8e7f-0a1b2c3d4e5f',
  label: 'Pixel',
  platform: 'android',
  clientKind: 'Android app',
  joinedAt: 0,
};
const forgetPairing = vi.fn().mockResolvedValue(undefined);
const link = {
  client: { forgetPairing },
  roomId: 'room',
} as unknown as RoomLink;
const HASH = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

let storage: Storage;
let hooks: { onHistory: Mock<NonNullable<RoomHooks['onHistory']>> };
beforeEach(() => {
  vi.mocked(sendFiles).mockReset();
  vi.mocked(onIncomingTransfer).mockReset();
  forgetPairing.mockClear();
  storage = memoryStorage();
  hooks = { onHistory: vi.fn() };
});

const render = (
  peerOf = (id: string) => (id === pixel.id ? pixel : undefined),
) =>
  renderHook(() =>
    useTransfers(link, vi.fn(), {
      onFile: vi.fn(),
      storage,
      hooks,
      peerOf,
    }),
  );

test('a completed send is logged with its file hashes, then reported', () => {
  let events!: TransferEvents;
  vi.mocked(sendFiles).mockImplementation((_d, _to, _files, e) => {
    events = e;
    return { offer, cancel: vi.fn(), resume: vi.fn() };
  });
  const { result } = render();
  act(() => {
    result.current.send(pixel.id, [
      { name: 'a.txt', mime: 'text/plain', data: new ArrayBuffer(3) },
    ]);
  });
  act(() => {
    events.onHashes?.([HASH]);
    events.onEnd('done');
  });

  const [entry] = loadHistory(storage);
  expect(entry).toMatchObject({
    kind: 'transfer',
    id: OFFER_ID,
    deviceUuid: pixel.deviceUuid,
    label: 'Pixel',
    platform: 'android',
    direction: 'sent',
    outcome: 'completed',
    totalBytes: 3,
    files: [
      { name: 'a.txt', sizeBytes: 3, mimeType: 'text/plain', sha256: HASH },
    ],
  });
  expect(hooks.onHistory).toHaveBeenCalledExactlyOnceWith(entry);
});

test("a sent file's temp copy is dropped when the transfer ends", () => {
  let events!: TransferEvents;
  vi.mocked(sendFiles).mockImplementation((_d, _to, _files, e) => {
    events = e;
    return { offer, cancel: vi.fn(), resume: vi.fn() };
  });
  const cleanup = vi.fn();
  const { result } = render();
  act(() => {
    result.current.send(pixel.id, [
      { name: 'a.txt', mime: 'text/plain', data: new ArrayBuffer(3), cleanup },
    ]);
  });
  expect(cleanup).not.toHaveBeenCalled();
  act(() => events.onEnd('cancelled'));
  expect(cleanup).toHaveBeenCalledOnce();
});

test('a send that cannot start drops the temp copy too', () => {
  vi.mocked(sendFiles).mockImplementation(() => {
    throw new Error('transfer: already transferring with that device');
  });
  const cleanup = vi.fn();
  const { result } = render();
  act(() => {
    expect(
      result.current.send(pixel.id, [
        {
          name: 'a.txt',
          mime: 'text/plain',
          data: new ArrayBuffer(3),
          cleanup,
        },
      ]),
    ).toBe('transfer: already transferring with that device');
  });
  expect(cleanup).toHaveBeenCalledOnce();
});

test('a disconnected send drops every temp copy without starting a transfer', () => {
  const files = ['a.txt', 'b.txt'].map(name => ({
    name,
    mime: 'text/plain',
    size: 3,
    read: async () => new ArrayBuffer(3),
    cleanup: vi.fn(),
  }));
  const { result } = renderHook(() =>
    useTransfers(undefined, vi.fn(), { onFile: vi.fn(), storage, hooks }),
  );

  act(() => {
    expect(result.current.send(pixel.id, files)).toBe('Not connected yet');
  });
  expect(sendFiles).not.toHaveBeenCalled();
  for (const file of files) expect(file.cleanup).toHaveBeenCalledOnce();
});

test('passes paceSend to sendFiles when enabled', () => {
  const sendFilesMock = vi.mocked(sendFiles);
  sendFilesMock.mockReturnValue({ offer, cancel: vi.fn(), resume: vi.fn() });
  const { result } = renderHook(() =>
    useTransfers(link, vi.fn(), {
      onFile: vi.fn(),
      storage,
      hooks,
      paceSend: true,
    }),
  );

  act(() => {
    result.current.send(pixel.id, [
      { name: 'a.txt', mime: 'text/plain', data: new ArrayBuffer(3) },
    ]);
  });
  expect(sendFilesMock.mock.calls[0][0].paceSend).toBe(true);
});

test('a send that loses its channel waits in the list as interrupted, then resumes', () => {
  let events!: TransferEvents;
  const resume = vi.fn();
  vi.mocked(sendFiles).mockImplementation((_d, _to, _files, e) => {
    events = e;
    return { offer, cancel: vi.fn(), resume };
  });
  const { result } = render();
  act(() => {
    result.current.send(pixel.id, [
      { name: 'a.txt', mime: 'text/plain', data: new ArrayBuffer(3) },
    ]);
  });
  // The controller finds the device again by uuid, through the same lookup.
  expect(vi.mocked(sendFiles).mock.calls[0][0].peerOf?.(pixel.id)).toBe(pixel);

  act(() => events.onInterrupted?.());
  const [view] = result.current.transfers;
  expect(view.status).toBe('interrupted');
  expect(isEnded(view)).toBe(false); // the list, not the notifications
  expect(loadHistory(storage)).toEqual([]);

  act(() => result.current.resume(OFFER_ID));
  expect(resume).toHaveBeenCalledOnce();
  act(() => events.onProgress?.({ percent: 50, speed: 1, secondsLeft: 1 }));
  expect(result.current.transfers[0].status).toBe('sending');
});

function offerIn(trusted = true) {
  if (trusted) trustPeer(storage, pixel);
  let handler!: (t: IncomingTransfer) => void;
  vi.mocked(onIncomingTransfer).mockImplementation((_d, h) => {
    handler = h;
    return () => {};
  });
  const r = render();
  const transfer = {
    from: pixel.id,
    offer,
    decline: vi.fn(),
    accept: vi.fn(),
  } satisfies IncomingTransfer;
  act(() => handler(transfer));
  return { ...r, transfer };
}

test('a transfer keeps the peer label after the device leaves', () => {
  const { result } = offerIn();
  expect(result.current.transfers[0].peerLabel).toBe('Pixel');

  // The sender's view too, not only an incoming offer.
  let events!: TransferEvents;
  vi.mocked(sendFiles).mockImplementation((_d, _to, _files, e) => {
    events = e;
    return { offer, cancel: vi.fn(), resume: vi.fn() };
  });
  act(() => {
    result.current.send(pixel.id, [
      { name: 'a.txt', mime: 'text/plain', data: new ArrayBuffer(3) },
    ]);
  });
  const sent = result.current.transfers.find(t => t.direction === 'out');
  expect(sent?.peerLabel).toBe('Pixel');
  act(() => events.onEnd('done'));
});

test('an offer from a device we no longer trust is refused and it is told', () => {
  const { result, transfer } = offerIn(false);

  expect(transfer.decline).toHaveBeenCalled();
  expect(forgetPairing).toHaveBeenCalledWith({ peer: pixel.id });
  expect(result.current.transfers).toEqual([]);
  expect(loadHistory(storage)).toEqual([]);
});

test('a declined offer is logged once as received / declined, no hashes', () => {
  const { result, transfer } = offerIn();
  act(() => result.current.decline(OFFER_ID));

  expect(transfer.decline).toHaveBeenCalled();
  const history = loadHistory(storage);
  expect(history).toHaveLength(1);
  expect(history[0]).toMatchObject({
    direction: 'received',
    outcome: 'declined',
    files: [{ name: 'a.txt', sizeBytes: 3, mimeType: 'text/plain' }],
  });
  expect(
    history[0].kind === 'transfer' && history[0].files[0],
  ).not.toHaveProperty('sha256');
});

test('an offer nobody answers expires on its own when the countdown ends', () => {
  vi.useFakeTimers({ now: Date.now() });
  const { result } = offerIn();

  // The sheet's countdown reaches 0 and the transfer leaves as expired —
  // the view says so; the history logs it as not accepted.
  act(() => vi.advanceTimersByTime(61_000));
  expect(result.current.transfers[0]?.status).toBe('expired');
  expect(loadHistory(storage)[0]).toMatchObject({
    direction: 'received',
    outcome: 'declined',
  });
  vi.useRealTimers();
});

test('a received transfer that fails keeps no hashes, even if some arrived', () => {
  const { result, transfer } = offerIn();
  let events!: TransferEvents;
  transfer.accept.mockImplementation(e => {
    events = e;
    return { cancel: vi.fn() };
  });
  act(() => result.current.accept(OFFER_ID));
  act(() => {
    events.onHashes?.([HASH]);
    events.onEnd('CHANNEL_LOST');
  });

  const [entry] = loadHistory(storage);
  expect(entry).toMatchObject({ direction: 'received', outcome: 'failed' });
  expect(entry.kind === 'transfer' && entry.files[0]).not.toHaveProperty(
    'sha256',
  );
  expect(hooks.onHistory).toHaveBeenCalledTimes(1);
});

test('nothing is logged for a device it never knew', () => {
  let events!: TransferEvents;
  vi.mocked(sendFiles).mockImplementation((_d, _to, _files, e) => {
    events = e;
    return { offer, cancel: vi.fn(), resume: vi.fn() };
  });
  const { result } = render(() => undefined);
  act(() => {
    result.current.send('stranger', []);
  });
  act(() => events.onEnd('done'));
  expect(loadHistory(storage)).toEqual([]);
  expect(hooks.onHistory).not.toHaveBeenCalled();
});

test('engine outcomes map to the stored ones', () => {
  expect(historyOutcome('done')).toBe('completed');
  expect(historyOutcome('declined')).toBe('declined');
  expect(historyOutcome('expired')).toBe('declined');
  expect(historyOutcome('cancelled')).toBe('cancelled');
  expect(historyOutcome('HASH_MISMATCH')).toBe('failed');
  expect(historyOutcome('CHANNEL_LOST')).toBe('failed');
});

test('a room key change on the same client keeps the incoming listener', () => {
  vi.mocked(onIncomingTransfer).mockReturnValue(() => {});
  const createPeer = vi.fn();
  const { rerender } = renderHook(
    ({ l }) => useTransfers(l, createPeer, { onFile: vi.fn() }),
    { initialProps: { l: link } },
  );
  // Its accepted transfers (and offers seen) live in that listener.
  rerender({ l: { ...link, roomId: 'room-2' } as RoomLink });
  expect(onIncomingTransfer).toHaveBeenCalledOnce();
});
