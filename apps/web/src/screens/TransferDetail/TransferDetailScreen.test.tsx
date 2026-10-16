import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { TransferEntry } from '@webdrop/client';
import TransferDetailScreen from './TransferDetailScreen';

afterEach(cleanup);

const transfer: TransferEntry = {
  kind: 'transfer',
  id: 'offer-1',
  at: 0,
  startedAt: 0,
  deviceUuid: 'pixel',
  label: 'Laptop B',
  platform: 'macos',
  direction: 'sent',
  outcome: 'completed',
  totalBytes: 1_048_576 + 3_145_728 + 14,
  files: [
    { name: 'one.bin', sizeBytes: 1_048_576, mimeType: '' },
    { name: 'two.bin', sizeBytes: 3_145_728, mimeType: '' },
    { name: 'three.txt', sizeBytes: 14, mimeType: 'text/plain' },
  ],
};

const rows = () =>
  [...document.querySelectorAll('.list .row')].map(r => [
    r.querySelector('.name')?.textContent,
    r.querySelector('.time')?.textContent,
  ]);

test('lists every file of the transfer with its size, then the total', () => {
  render(<TransferDetailScreen transfer={transfer} onBack={vi.fn()} />);
  expect(screen.getByRole('heading', { name: 'To Laptop B' })).toBeTruthy();
  expect(screen.getByText(/Sent 3 files/)).toBeTruthy();
  expect(rows()).toEqual([
    ['one.bin', '1.0 MB'],
    ['two.bin', '3.0 MB'],
    ['three.txt', '14 B'],
    ['Total sent', '4.0 MB'],
  ]);
});

test('the total says received, or offered when nothing moved', () => {
  const { unmount } = render(
    <TransferDetailScreen
      transfer={{ ...transfer, direction: 'received' }}
      onBack={vi.fn()}
    />,
  );
  expect(screen.getByRole('heading', { name: 'From Laptop B' })).toBeTruthy();
  expect(rows().at(-1)).toEqual(['Total received', '4.0 MB']);
  unmount();

  render(
    <TransferDetailScreen
      transfer={{ ...transfer, outcome: 'declined' }}
      onBack={vi.fn()}
    />,
  );
  expect(rows().at(-1)).toEqual(['Total offered', '4.0 MB']);
});

test('an unknown transfer says so; Back goes back', () => {
  const onBack = vi.fn();
  render(<TransferDetailScreen onBack={onBack} />);
  expect(
    screen.getByRole('heading', { name: 'Transfer not found' }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(onBack).toHaveBeenCalled();
});
