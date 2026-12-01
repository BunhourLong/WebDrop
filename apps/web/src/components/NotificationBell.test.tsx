import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { TransferView } from '@webdrop/client';
import NotificationBell from './NotificationBell';

afterEach(cleanup);

const ended = (id: string, over: Partial<TransferView> = {}): TransferView => ({
  id,
  peer: 'p1',
  direction: 'in',
  files: [
    { name: 'a.txt', size: 3, fileId: 'f1', mime: 'text/plain' },
    { name: 'b.pdf', size: 400, fileId: 'f2', mime: 'application/pdf' },
  ],
  totalBytes: 403,
  status: 'done',
  percent: 100,
  speed: 0,
  ...over,
});

const renderBell = (transfers: TransferView[], onDismiss = vi.fn()) =>
  render(
    <NotificationBell
      transfers={transfers}
      labelOf={() => 'Pixel'}
      onDismiss={onDismiss}
    />,
  );

const bell = () => screen.getByRole('button', { name: /Notifications/ });

test('the badge counts the notifications and caps at 99+', () => {
  renderBell([]);
  expect(bell().querySelector('.bell-count')).toBeNull();
  cleanup();

  renderBell([ended('t1'), ended('t2')]);
  expect(bell().querySelector('.bell-count')?.textContent).toBe('2');
  cleanup();

  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => ended(`t${i}`));
  renderBell(many(99));
  expect(bell().querySelector('.bell-count')?.textContent).toBe('99');
  cleanup();

  renderBell(many(100));
  expect(bell().querySelector('.bell-count')?.textContent).toBe('99+');
  expect(bell().getAttribute('aria-label')).toBe('Notifications (100)');
});

test('opens a dropdown with each outcome; clear removes one', () => {
  const onDismiss = vi.fn();
  renderBell(
    [ended('t1'), ended('t2', { status: 'HASH_MISMATCH' })],
    onDismiss,
  );
  expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull();

  fireEvent.click(bell());
  expect(bell().getAttribute('aria-expanded')).toBe('true');
  const menu = screen.getByRole('region', { name: 'Notifications' });
  // Figure 29f: the result carries per-file verification marks.
  expect(menu.textContent).toContain('From Pixel');
  expect(menu.textContent).toContain('✓ received and verified');
  expect(menu.textContent).toContain('✓ a.txt');
  expect(menu.textContent).toContain('✗ damaged, discarded');
  expect(menu.textContent).toContain('✗ b.pdf');

  fireEvent.click(screen.getAllByRole('button', { name: 'clear' })[1]);
  expect(onDismiss).toHaveBeenCalledExactlyOnceWith('t2');
});

test('uses the label recorded on the transfer when the peer is gone', () => {
  render(
    <NotificationBell
      transfers={[ended('t1', { peerLabel: 'Pixel 8' })]}
      labelOf={() => 'Other device'}
      onDismiss={vi.fn()}
    />,
  );
  fireEvent.click(bell());
  const menu = screen.getByRole('region', { name: 'Notifications' });
  expect(menu.textContent).toContain('From Pixel 8');
  expect(menu.textContent).not.toContain('Other device');
});

test('says so when there is nothing; a click outside closes it', () => {
  renderBell([]);
  fireEvent.click(bell());
  expect(
    screen.getByRole('region', { name: 'Notifications' }).textContent,
  ).toContain('No notifications');

  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull();
});
