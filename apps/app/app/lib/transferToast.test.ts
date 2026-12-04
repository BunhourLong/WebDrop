import { Platform } from 'react-native';
import type { TransferView } from '@webdrop/client';
import {
  interruptedToast,
  nextTransferToast,
  transferOutcome,
  transferToast,
} from './transferToast';

const t = (over: Partial<TransferView>): TransferView => ({
  id: 't1',
  peer: 'p',
  direction: 'out',
  files: [{ fileId: 'f', name: 'photo.jpg', size: 1, mime: '' }],
  totalBytes: 1,
  status: 'done',
  percent: 100,
  speed: 0,
  ...over,
});

test('success both ways', () => {
  expect(transferToast(t({}), 'Laptop')).toEqual({
    kind: 'success',
    message: 'Sent photo.jpg to Laptop',
  });
  expect(transferToast(t({ direction: 'in' }), 'Laptop')).toEqual({
    kind: 'success',
    message: 'Received photo.jpg from Laptop',
  });
});

test('Android: a received file gets no toast; its "Saved … to …" one stays', () => {
  const os = Platform.OS;
  Platform.OS = 'android';
  const received = transferToast(t({ direction: 'in' }), 'Laptop');
  const sent = transferToast(t({}), 'Laptop');
  Platform.OS = os;
  expect(received).toBeUndefined();
  expect(sent?.message).toBe('Sent photo.jpg to Laptop');
});

test('failure says what broke', () => {
  expect(transferToast(t({ status: 'CHANNEL_LOST' }), 'Laptop')).toEqual({
    kind: 'error',
    message: "Couldn't send photo.jpg to Laptop. The connection dropped.",
  });
  const two = [
    { fileId: 'a', name: 'a', size: 1, mime: '' },
    { fileId: 'b', name: 'b', size: 1, mime: '' },
  ];
  expect(
    transferToast(
      t({ direction: 'in', status: 'HASH_MISMATCH', files: two }),
      'Laptop',
    )?.message,
  ).toBe(
    "Couldn't receive 2 files from Laptop. The file arrived damaged and was discarded.",
  );
});

test('the other side declining what we sent is a neutral toast', () => {
  expect(transferToast(t({ status: 'declined' }), 'Laptop')).toEqual({
    kind: 'neutral',
    message: 'Laptop declined photo.jpg',
  });
  // Declining their offer ourselves needs no toast.
  expect(
    transferToast(t({ status: 'declined', direction: 'in' }), 'Laptop'),
  ).toBeUndefined();
});

test('no toast while running, or when someone chose to stop', () => {
  for (const status of [
    'waiting',
    'sending',
    'interrupted', // not over: it resumes on its own
    'cancelled',
    'expired',
  ] as const) {
    expect(transferToast(t({ status }), 'Laptop')).toBeUndefined();
  }
});

test('a dropped channel gets an immediate toast, unlike the quiet endings', () => {
  expect(interruptedToast('Laptop')).toEqual({
    kind: 'error',
    message: 'Connection lost. Reconnecting to Laptop…',
  });
});

describe('nextTransferToast', () => {
  const labelOf = () => 'Laptop';
  const reconnecting = {
    kind: 'error',
    message: 'Connection lost. Reconnecting to Laptop…',
  };

  test('toasts an interruption once across duplicate renders', () => {
    const toasted = new Map<string, TransferView['status']>();
    const interrupted = t({ status: 'interrupted' });
    expect(nextTransferToast([interrupted], toasted, labelOf)).toEqual(
      reconnecting,
    );
    expect(
      nextTransferToast([{ ...interrupted }], toasted, labelOf),
    ).toBeUndefined();
  });

  test.each(['sending', 'receiving'] as const)(
    'toasts a second interruption after resuming %s',
    status => {
      const toasted = new Map<string, TransferView['status']>();
      const interrupted = t({
        status: 'interrupted',
        direction: status === 'sending' ? 'out' : 'in',
      });
      expect(nextTransferToast([interrupted], toasted, labelOf)).toEqual(
        reconnecting,
      );
      expect(
        nextTransferToast([{ ...interrupted, status }], toasted, labelOf),
      ).toBeUndefined();
      expect(nextTransferToast([interrupted], toasted, labelOf)).toEqual(
        reconnecting,
      );
    },
  );

  test.each([
    [
      ['sending', 'done'],
      [undefined, { kind: 'success', message: 'Sent photo.jpg to Laptop' }],
    ],
    [
      ['CHANNEL_LOST'],
      [
        {
          kind: 'error',
          message: "Couldn't send photo.jpg to Laptop. The connection dropped.",
        },
      ],
    ],
    [
      ['sending', 'cancelled'],
      [undefined, undefined],
    ],
  ] as const)(
    'handles the outcome after interruption and %j',
    (statuses, expected) => {
      const toasted = new Map<string, TransferView['status']>();
      expect(
        nextTransferToast([t({ status: 'interrupted' })], toasted, labelOf),
      ).toEqual(reconnecting);
      const notes = statuses.map(status =>
        nextTransferToast([t({ status })], toasted, labelOf),
      );
      expect(notes).toEqual(expected);
    },
  );
});

test('the notification row: success, error with its reason, or neutral', () => {
  expect(transferOutcome(t({}))).toEqual({
    kind: 'success',
    text: 'Sent and verified',
  });
  expect(transferOutcome(t({ status: 'CHANNEL_LOST' }))).toEqual({
    kind: 'error',
    text: 'Failed. The connection dropped.',
  });
  expect(transferOutcome(t({ status: 'declined' }))).toEqual({
    kind: 'neutral',
    text: 'Not accepted',
  });
  expect(transferOutcome(t({ status: 'declined', direction: 'in' })).text).toBe(
    'You declined',
  );
  expect(transferOutcome(t({ status: 'expired' })).kind).toBe('neutral');
});
