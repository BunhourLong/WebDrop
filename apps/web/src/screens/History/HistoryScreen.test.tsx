import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { TransferEntry } from '@webdrop/client';
import HistoryScreen from './HistoryScreen';

afterEach(cleanup);

test('an empty history says so', () => {
  render(<HistoryScreen history={[]} />);
  expect(screen.getByText('No transfers yet.')).toBeTruthy();
});

test('a transfer row names who it was with and opens that transfer', () => {
  const sent: TransferEntry = {
    kind: 'transfer',
    id: 'offer-1',
    at: 0,
    startedAt: 0,
    deviceUuid: 'pixel',
    label: 'Pixel',
    platform: 'android',
    direction: 'sent',
    outcome: 'completed',
    totalBytes: 3,
    files: [{ name: 'a.txt', sizeBytes: 3, mimeType: 'text/plain' }],
  };
  render(
    <HistoryScreen
      history={[sent, { ...sent, id: 'offer-2', direction: 'received' }]}
    />,
  );
  const to = screen.getByRole('link', { name: /To Pixel/ });
  expect(to.getAttribute('href')).toBe('#/history/transfer/offer-1');
  expect(to.textContent).toContain('Sent a.txt');
  const from = screen.getByRole('link', { name: /From Pixel/ });
  expect(from.getAttribute('href')).toBe('#/history/transfer/offer-2');
});
