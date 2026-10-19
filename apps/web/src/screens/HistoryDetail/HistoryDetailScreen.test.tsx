import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { TransferEntry } from '@webdrop/client';
import HistoryDetailScreen from './HistoryDetailScreen';

afterEach(cleanup);

const entry: TransferEntry = {
  kind: 'transfer',
  id: 'offer-1',
  at: 0,
  startedAt: 0,
  deviceUuid: 'pixel',
  label: 'Pixel',
  platform: 'android',
  direction: 'received',
  outcome: 'declined',
  totalBytes: 3,
  files: [{ name: 'a.txt', sizeBytes: 3, mimeType: 'text/plain' }],
};

test("lists the device's transfers, each opening its files, and goes back", () => {
  const onBack = vi.fn();
  render(
    <HistoryDetailScreen
      entries={[
        { ...entry, id: 'offer-2', direction: 'sent', outcome: 'completed' },
        entry,
      ]}
      onBack={onBack}
    />,
  );
  expect(screen.getByRole('heading', { name: 'Pixel' })).toBeTruthy();
  expect(screen.getByText('Sent a.txt')).toBeTruthy();
  expect(screen.getByText('Declined a.txt')).toBeTruthy();
  expect(
    screen.getByRole('link', { name: /Declined a.txt/ }).getAttribute('href'),
  ).toBe('#/history/transfer/offer-1');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(onBack).toHaveBeenCalled();
});
