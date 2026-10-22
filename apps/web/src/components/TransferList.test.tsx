import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { TransferView } from '@webdrop/client';
import TransferList from './TransferList';

// jsdom has no canvas for the celebration to paint on.
vi.mock('canvas-confetti', () => ({ default: vi.fn() }));

afterEach(cleanup);

const offer: TransferView = {
  id: 'offer-1',
  peer: 'p1',
  direction: 'in',
  files: [
    { name: 'a.txt', size: 3, fileId: 'f1', mime: 'text/plain' },
    { name: 'b.pdf', size: 400, fileId: 'f2', mime: 'application/pdf' },
  ],
  totalBytes: 403,
  status: 'offered',
  percent: 0,
  speed: 0,
  expiresAt: Date.now() + 30_000,
};

const view = (over: Partial<TransferView> = {}): TransferView => ({
  ...offer,
  ...over,
});

const renderList = (
  transfers: TransferView[],
  handlers: Partial<Parameters<typeof TransferList>[0]> = {},
) =>
  render(
    <TransferList
      transfers={transfers}
      labelOf={() => 'Pixel'}
      onAccept={vi.fn()}
      onDecline={vi.fn()}
      onCancel={vi.fn()}
      onResume={vi.fn()}
      {...handlers}
    />,
  );

test('an offer opens as a sheet: device, each file, expiry, one-tap answer', () => {
  const onAccept = vi.fn();
  const onDecline = vi.fn();
  const { container } = renderList([offer], { onAccept, onDecline });

  const sheet = screen.getByRole('region', { name: 'Incoming' });
  expect(sheet.className).toBe('sheet');
  expect(sheet.textContent).toContain('From Pixel');
  expect(sheet.textContent).toContain('a.txt · 3 B');
  expect(sheet.textContent).toContain('b.pdf · 400 B');
  expect(sheet.textContent).toContain('expires in');
  expect(container.querySelector('.sheet-backdrop')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'accept' }));
  expect(onAccept).toHaveBeenCalledExactlyOnceWith('offer-1');
  fireEvent.click(screen.getByRole('button', { name: 'decline' }));
  expect(onDecline).toHaveBeenCalledExactlyOnceWith('offer-1');
});

test('tapping the backdrop declines the offer, accepting nothing', () => {
  const onAccept = vi.fn();
  const onDecline = vi.fn();
  renderList([offer], { onAccept, onDecline });

  fireEvent.click(document.querySelector('.sheet-backdrop')!);
  expect(onDecline).toHaveBeenCalledWith('offer-1');
  expect(onAccept).not.toHaveBeenCalled();
});

test('no bare list while only offers are pending', () => {
  renderList([offer]);
  expect(screen.queryByRole('region', { name: 'Transfers' })).toBeNull();
});

test('progress stays in the list, never in a sheet; outcomes leave it', () => {
  renderList([
    view({ id: 't2', status: 'receiving', percent: 40, speed: 100 }),
    view({ id: 't3', status: 'done', percent: 100 }),
  ]);
  expect(screen.queryByRole('region', { name: 'Incoming' })).toBeNull();
  const list = screen.getByRole('region', { name: 'Transfers' });
  // Figure 29e: big percent, bytes of bytes, time left, the current file.
  expect(list.textContent).toContain('40%');
  expect(list.textContent).toContain('161 B of 403 B');
  expect(list.textContent).toContain('–2s left');
  expect(list.textContent).toContain('b.pdf');
  // Ended transfers are in the NotificationBell.
  expect(list.textContent).not.toContain('verified');
  expect(list.querySelectorAll('.sheet')).toHaveLength(0);
});

test('a running offer and a finished transfer split between sheet and list', () => {
  renderList([offer, view({ id: 't2', status: 'receiving', percent: 5, speed: 9 })]);
  expect(screen.getByRole('region', { name: 'Incoming' })).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Transfers' }).textContent).toContain(
    '5%',
  );
});

test('an interrupted send keeps its place and progress, with resume first', () => {
  const onResume = vi.fn();
  const onCancel = vi.fn();
  renderList([view({ direction: 'out', status: 'interrupted', percent: 48 })], {
    onResume,
    onCancel,
  });

  expect(screen.getByRole('status').textContent).toBe(
    'Interrupted · resumes when Pixel is back',
  );
  expect(screen.getByRole('progressbar').getAttribute('value')).toBe('48');
  const buttons = screen.getAllByRole('button');
  expect(buttons.map(b => b.textContent)).toEqual(['resume', 'cancel']);

  fireEvent.click(buttons[0]);
  expect(onResume).toHaveBeenCalledExactlyOnceWith('offer-1');
  fireEvent.click(buttons[1]);
  expect(onCancel).toHaveBeenCalledExactlyOnceWith('offer-1');
});

test('an interrupted receive waits for the sender: cancel only', () => {
  renderList([view({ status: 'interrupted', percent: 48 })]);

  expect(screen.getByRole('status').textContent).toBe(
    'Interrupted · waiting for Pixel',
  );
  expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual([
    'cancel',
  ]);
});
