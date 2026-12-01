import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { Pairing, TransferView } from '@webdrop/client';
import type { Peer } from '@webdrop/shared';
import HomeScreen from './HomeScreen';

// jsdom has no canvas for the celebration to paint on.
vi.mock('canvas-confetti', () => ({ default: vi.fn() }));

afterEach(cleanup);

const peer = { deviceUuid: '', joinedAt: 0 };
const peers: Peer[] = [
  {
    ...peer,
    id: 'me',
    label: 'Laptop',
    platform: 'macos',
    clientKind: 'browser',
  },
  {
    ...peer,
    id: 'other',
    deviceUuid: 'pixel-uuid',
    label: 'Pixel',
    platform: 'android',
    clientKind: 'Android app',
  },
];

type Props = Parameters<typeof HomeScreen>[0];

function renderHome(props: Partial<Props> = {}) {
  const handlers = {
    onRename: vi.fn(),
    onPair: vi.fn(),
    onRedeemPin: vi.fn(),
    onClosePairing: vi.fn(),
    onRefresh: vi.fn(),
  };
  render(
    <HomeScreen
      peers={peers}
      selfId="me"
      trusted={{}}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

const nameField = () => screen.getByRole('textbox', { name: 'Device name' });

test('lists every peer with its meta line and marks you', () => {
  renderHome();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('WebDrop');
  expect(screen.getByText('2')).toBeTruthy();
  const rows = screen.getAllByRole('listitem').map(li => li.textContent);
  expect(rows).toEqual([
    'Laptop (you)macos · browseredit',
    'Pixelandroid · Android apppair',
  ]);
});

test('refresh asks the room to re-list its devices', () => {
  const { onRefresh } = renderHome();
  fireEvent.click(screen.getByRole('button', { name: 'refresh' }));
  expect(onRefresh).toHaveBeenCalledOnce();
});

test('only your own row can be renamed; the others can be paired', () => {
  const { onPair } = renderHome();
  expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual([
    'refresh',
    'edit',
    'pair',
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'pair' }));
  expect(onPair).toHaveBeenCalledExactlyOnceWith('other');
});

test('a trusted peer is marked with a badge', () => {
  renderHome({ trusted: { 'pixel-uuid': {} as never } });
  const meta = screen.getByText(/^android · Android app/);
  expect(meta.querySelector('.badge')?.textContent).toBe('Trusted');
  // Your own row never wears the badge, even if the uuid were listed.
  expect(screen.queryByText(/Laptop.*Trusted/)).toBeNull();
});

test('nothing is editable before the join lands', () => {
  renderHome({ selfId: undefined });
  expect(screen.queryAllByRole('button')).toHaveLength(0);
  expect(screen.queryByText(/\(you\)/)).toBeNull();
});

test('a spinner stands in for the devices until the join lands', () => {
  renderHome({ selfId: undefined });
  expect(
    screen.getByRole('status', { name: 'Finding devices' }).textContent,
  ).toContain('Finding devices');
  expect(screen.queryByRole('region', { name: /Devices/ })).toBeNull();
  cleanup();

  renderHome();
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByRole('region', { name: /Devices/ })).toBeTruthy();
});

test('edit opens a focused field with the current name and stays open', () => {
  const { onRename } = renderHome();
  fireEvent.click(screen.getByRole('button', { name: 'edit' }));

  expect(onRename).not.toHaveBeenCalled();
  expect((nameField() as HTMLInputElement).value).toBe('Laptop');
  expect(document.activeElement).toBe(nameField());
  expect(nameField().getAttribute('maxlength')).toBe('40');
  expect(screen.getByRole('button', { name: 'save' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'edit' })).toBeNull();
});

test('Enter sends the trimmed name and closes the field', () => {
  const { onRename } = renderHome();
  fireEvent.click(screen.getByRole('button', { name: 'edit' }));
  fireEvent.change(nameField(), { target: { value: '  Hour laptop  ' } });
  fireEvent.submit(nameField());

  expect(onRename).toHaveBeenCalledExactlyOnceWith('Hour laptop');
  expect(screen.queryByRole('textbox')).toBeNull();
});

test('the save button sends the name too', () => {
  const { onRename } = renderHome();
  fireEvent.click(screen.getByRole('button', { name: 'edit' }));
  fireEvent.change(nameField(), { target: { value: 'Desk' } });
  fireEvent.click(screen.getByRole('button', { name: 'save' }));

  expect(onRename).toHaveBeenCalledExactlyOnceWith('Desk');
  expect(screen.queryByRole('textbox')).toBeNull();
});

test('a blank name closes the field without renaming', () => {
  const { onRename } = renderHome();
  fireEvent.click(screen.getByRole('button', { name: 'edit' }));
  fireEvent.change(nameField(), { target: { value: '   ' } });
  fireEvent.submit(nameField());

  expect(onRename).not.toHaveBeenCalled();
  expect(screen.getByText('Laptop (you)')).toBeTruthy();
});

test('shows the error as an alert only when there is one', () => {
  renderHome();
  expect(screen.queryByRole('alert')).toBeNull();
  cleanup();

  renderHome({ error: 'operation has timed out' });
  expect(screen.getByRole('alert').textContent).toBe('operation has timed out');
});

const panel = () => screen.getByRole('region', { name: /pair/i });

test('sender sees the PIN and a countdown, and can cancel', () => {
  vi.useFakeTimers({ now: 0 });
  const pairing: Pairing = {
    step: 'showing',
    peer: 'other',
    pin: '0420',
    expiresAt: 60_000,
  };
  const { onClosePairing } = renderHome({ pairing });

  expect(panel().textContent).toContain('Pair with Pixel');
  expect(screen.getByText('0420')).toBeTruthy();
  expect(screen.getByText('60s left')).toBeTruthy();
  act(() => vi.advanceTimersByTime(2_000));
  expect(screen.getByText('58s left')).toBeTruthy();
  vi.useRealTimers();

  // No second pairing while one is open.
  expect(screen.queryByRole('button', { name: 'pair' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
  expect(onClosePairing).toHaveBeenCalledWith('other');
});

test('tapping the backdrop closes the pairing sheet', () => {
  const { onClosePairing } = renderHome({
    pairing: { step: 'showing', peer: 'other', pin: '0420', expiresAt: 60_000 },
  });
  fireEvent.click(document.querySelector('.sheet-backdrop')!);
  expect(onClosePairing).toHaveBeenCalledWith('other');
});

test('receiver types the PIN into 4 boxes; the 4th digit sends it', () => {
  const pairing: Pairing = { step: 'entering', peer: 'other', attemptsLeft: 3 };
  const { onRedeemPin, onClosePairing } = renderHome({ pairing });
  const field = screen.getByRole('textbox', { name: 'PIN' });
  const boxes = () =>
    [...panel().querySelectorAll('.pin-box')].map(b => b.textContent);

  expect(panel().textContent).toContain('Pixel wants to pair');
  expect(screen.getByText('Wrong PIN, 3 tries left.')).toBeTruthy();
  expect(boxes()).toEqual(['', '', '', '']);
  expect(screen.queryByRole('button', { name: 'pair' })).toBeNull();

  fireEvent.change(field, { target: { value: '04a2' } });
  expect((field as HTMLInputElement).value).toBe('042');
  expect(boxes()).toEqual(['0', '4', '2', '']);
  expect(onRedeemPin).not.toHaveBeenCalled();

  fireEvent.change(field, { target: { value: '0420' } });
  expect(onRedeemPin).toHaveBeenCalledExactlyOnceWith('other', '0420');
  expect((field as HTMLInputElement).value).toBe('');
  expect(boxes()).toEqual(['', '', '', '']);

  // A pasted longer string keeps only the first 4 digits.
  fireEvent.change(field, { target: { value: '1234 5678' } });
  expect(onRedeemPin).toHaveBeenLastCalledWith('other', '1234');

  fireEvent.click(screen.getByRole('button', { name: 'decline' }));
  expect(onClosePairing).toHaveBeenCalledWith('other');
});

test('a wrong PIN shakes the boxes, then it stops', () => {
  vi.useFakeTimers();
  const props = {
    peers,
    selfId: 'me',
    trusted: {},
    onRename: vi.fn(),
    onPair: vi.fn(),
    onRedeemPin: vi.fn(),
    onClosePairing: vi.fn(),
    onRefresh: vi.fn(),
  };
  const { rerender } = render(
    <HomeScreen {...props} pairing={{ step: 'entering', peer: 'other' }} />,
  );
  expect(panel().className).not.toContain('shake');

  // The server answers a wrong code: tries appear — the boxes shake.
  rerender(
    <HomeScreen
      {...props}
      pairing={{ step: 'entering', peer: 'other', attemptsLeft: 4 }}
    />,
  );
  expect(panel().className).toContain('shake');
  act(() => vi.advanceTimersByTime(400));
  expect(panel().className).not.toContain('shake');
  vi.useRealTimers();
});

test('Escape closes the pairing sheet and declines offers', () => {
  const { onClosePairing } = renderHome({
    pairing: { step: 'showing', peer: 'other', pin: '0420', expiresAt: 60_000 },
  });
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(onClosePairing).toHaveBeenCalledWith('other');
  cleanup();
  const transfer = { ...transferControls(), list: [] };
  const offer: TransferView = {
    id: 'offer-1',
    peer: 'other',
    direction: 'in',
    files: [
      {
        fileId: 'f1',
        name: 'a.txt',
        size: 3,
        mime: 'text/plain',
      },
    ],
    totalBytes: 3,
    status: 'offered',
    percent: 0,
    speed: 0,
    expiresAt: Date.now() + 30_000,
  };
  renderHome({
    trusted: { 'pixel-uuid': {} as never },
    transfer: { ...transfer, list: [offer] },
  });
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(transfer.onDecline).toHaveBeenCalledWith('offer-1');
  expect(transfer.onAccept).not.toHaveBeenCalled();
});

test('shows the outcome, even after the peer left', () => {
  renderHome({ pairing: { step: 'paired', peer: 'other' } });
  expect(panel().textContent).toContain('Paired with Pixel');
  cleanup();

  renderHome({ pairing: { step: 'failed', peer: 'gone', reason: 'left' } });
  expect(panel().textContent).toContain('Other device left the network.');
  cleanup();

  renderHome({
    pairing: { step: 'failed', peer: 'other', reason: 'attempts' },
  });
  expect(panel().textContent).toContain('Too many wrong PINs.');
});

const transferControls = () => ({
  list: [],
  onSend: vi.fn(),
  onAccept: vi.fn(),
  onDecline: vi.fn(),
  onCancel: vi.fn(),
  onResume: vi.fn(),
  onDismiss: vi.fn(),
});

test('a finished transfer moves from the list into the bell', () => {
  const transfer = transferControls();
  const view = (id: string, status: TransferView['status']): TransferView => ({
    id,
    peer: 'other',
    direction: 'out',
    files: [{ name: `${id}.txt`, size: 3, fileId: id, mime: 'text/plain' }],
    totalBytes: 3,
    status,
    percent: status === 'done' ? 100 : 50,
    speed: 0,
  });
  renderHome({
    transfer: {
      ...transfer,
      list: [view('t1', 'done'), view('t2', 'sending')],
    },
  });
  // The running one keeps its cancel on Home; the finished one is only in
  // the bell.
  const list = screen.getByRole('region', { name: 'Transfers' });
  expect(list.textContent).toContain('To Pixel');
  expect(list.textContent).not.toContain('t1.txt');

  const bell = screen.getByRole('button', { name: 'Notifications (1)' });
  fireEvent.click(bell);
  const menu = screen.getByRole('region', { name: 'Notifications' });
  expect(menu.textContent).toContain('t1.txt');
  expect(menu.textContent).not.toContain('t2.txt');
  fireEvent.click(screen.getByRole('button', { name: 'clear' }));
  expect(transfer.onDismiss).toHaveBeenCalledExactlyOnceWith('t1');
});

test('files dropped on a trusted row wait until send (C1)', () => {
  const transfer = transferControls();
  renderHome({ trusted: { 'pixel-uuid': {} as never }, transfer });
  const row = screen.getByText('Pixel').closest('.row')!;

  fireEvent.dragOver(row);
  expect(row.className).toContain('dropping');
  fireEvent.dragLeave(row);
  expect(row.className).not.toContain('dropping');

  const a = new File(['hello'], 'a.txt', { type: 'text/plain' });
  const b = new File(['hi'], 'b.txt', { type: 'text/plain' });
  fireEvent.dragOver(row);
  fireEvent.drop(row, { dataTransfer: { files: [a] } } as never);
  expect(row.className).not.toContain('dropping');
  fireEvent.drop(row, { dataTransfer: { files: [b] } } as never);
  expect(transfer.onSend).not.toHaveBeenCalled();
  expect(screen.getByText(/a\.txt/)).toBeTruthy();
  expect(screen.getByText(/b\.txt/)).toBeTruthy();

  fireEvent.click(
    screen.getByRole('button', { name: 'Send 2 files to Pixel' }),
  );
  expect(transfer.onSend).toHaveBeenCalledExactlyOnceWith('other', [a, b]);
  expect(screen.queryByText(/a\.txt/)).toBeNull();
});

test('× takes a queued file back out; the last one hides send', () => {
  const transfer = transferControls();
  renderHome({ trusted: { 'pixel-uuid': {} as never }, transfer });
  const a = new File(['a'], 'a.txt');
  const b = new File(['b'], 'b.txt');
  fireEvent.change(screen.getByLabelText('Choose files for Pixel'), {
    target: { files: [a, b] },
  });
  expect(transfer.onSend).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Remove a.txt' }));
  expect(screen.queryByText(/a\.txt/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Send 1 file to Pixel' }));
  expect(transfer.onSend).toHaveBeenCalledExactlyOnceWith('other', [b]);

  fireEvent.change(screen.getByLabelText('Choose files for Pixel'), {
    target: { files: [a] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Remove a.txt' }));
  expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
});

test('a drop on an untrusted or own row does nothing', () => {
  const transfer = transferControls();
  renderHome({ transfer });
  const row = screen.getByText('Pixel').closest('.row')!;
  fireEvent.drop(row, {
    dataTransfer: { files: [new File(['x'], 'x.txt')] },
  } as never);
  expect(transfer.onSend).not.toHaveBeenCalled();

  const own = screen.getByText(/Laptop/).closest('.row')!;
  fireEvent.drop(own, {
    dataTransfer: { files: [new File(['x'], 'x.txt')] },
  } as never);
  expect(transfer.onSend).not.toHaveBeenCalled();
});

test('the drop tip shows with a trusted peer and hides without one', () => {
  renderHome({ transfer: transferControls() });
  expect(screen.queryByText(/Drop files on a device/)).toBeNull();

  renderHome({ trusted: { 'pixel-uuid': {} as never }, transfer: transferControls() });
  expect(screen.getByText(/Drop files on a device/)).toBeTruthy();
});
