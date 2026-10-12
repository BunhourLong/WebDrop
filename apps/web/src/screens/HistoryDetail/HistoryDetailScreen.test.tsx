import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { HistoryEntry } from '@webdrop/client';
import HistoryDetailScreen from './HistoryDetailScreen';

afterEach(cleanup);

const entry: HistoryEntry = {
  kind: 'pairing',
  at: 0,
  deviceUuid: 'pixel',
  label: 'Pixel',
  platform: 'android',
  role: 'receiver',
  outcome: 'closed',
};

test("lists the device's pairings and goes back", () => {
  const onBack = vi.fn();
  render(
    <HistoryDetailScreen
      entries={[{ ...entry, role: 'sender', outcome: 'paired' }, entry]}
      onBack={onBack}
    />,
  );
  expect(screen.getByRole('heading', { name: 'Pixel' })).toBeTruthy();
  expect(screen.getByText('Paired')).toBeTruthy();
  expect(screen.getByText('You declined')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(onBack).toHaveBeenCalled();
});
