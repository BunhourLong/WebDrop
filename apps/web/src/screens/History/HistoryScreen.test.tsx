import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { HistoryEntry } from '@webdrop/client';
import HistoryScreen from './HistoryScreen';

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

test('an empty history says so', () => {
  render(<HistoryScreen history={[]} />);
  expect(screen.getByText('No pairings or transfers yet.')).toBeTruthy();
});

test('each row links to its device', () => {
  render(<HistoryScreen history={[entry]} />);
  const row = screen.getByRole('link', { name: /Pixel/ });
  expect(row.getAttribute('href')).toBe('#/history/pixel');
  expect(row.textContent).toContain('You declined');
});
