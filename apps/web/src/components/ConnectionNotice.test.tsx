import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { TransferView } from '@webdrop/client';
import ConnectionNotice from './ConnectionNotice';

afterEach(cleanup);

const transfer = (direction: 'in' | 'out'): TransferView => ({
  id: 'offer-1',
  peer: 'B',
  direction,
  files: [{ fileId: 'f1', name: 'movie.mp4', size: 10, mime: 'video/mp4' }],
  totalBytes: 10,
  status: 'interrupted',
  percent: 40,
  speed: 0,
});

test('an interrupted send offers resume and cancel', () => {
  const onResume = vi.fn();
  const onCancel = vi.fn();
  render(
    <ConnectionNotice
      transfer={transfer('out')}
      who="Pixel"
      onResume={onResume}
      onCancel={onCancel}
    />,
  );

  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.getByText('Connection lost')).toBeTruthy();
  expect(screen.getByText(/Retrying to Pixel/)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'resume' }));
  fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
  expect(onResume).toHaveBeenCalledWith('offer-1');
  expect(onCancel).toHaveBeenCalledWith('offer-1');
});

test('an interrupted receive only offers cancel', () => {
  render(
    <ConnectionNotice
      transfer={transfer('in')}
      who="Pixel"
      onResume={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  expect(screen.getByText(/Waiting for Pixel/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'resume' })).toBeNull();
  expect(screen.getByRole('button', { name: 'cancel' })).toBeTruthy();
});
