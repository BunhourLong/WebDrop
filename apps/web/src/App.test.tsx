import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useRoom } from '@webdrop/client';
import App from './App';
import { DEVICE } from './device';
import { environment } from './environment';
import { storage } from './services/storage';

vi.mock('@webdrop/client', () => ({ useRoom: vi.fn() }));

afterEach(cleanup);

test('joins the room and wires Home to it', () => {
  const rename = vi.fn();
  vi.mocked(useRoom).mockReturnValue({
    peers: [{ ...DEVICE, id: 'me', joinedAt: 0 }],
    selfId: 'me',
    error: undefined,
    rename,
    pairing: undefined,
    trusted: {},
    pair: vi.fn(),
    redeemPin: vi.fn(),
    closePairing: vi.fn(),
  });
  render(<App />);

  expect(useRoom).toHaveBeenCalledWith(
    environment.SIGNALLING_URL,
    DEVICE,
    storage,
  );
  const home = screen.getByRole('link', { name: 'Home' });
  expect(home.getAttribute('aria-current')).toBe('page');
  expect(screen.getByText('Web browser (you)')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'edit' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Desk' } });
  fireEvent.submit(screen.getByRole('textbox'));
  expect(rename).toHaveBeenCalledWith('Desk');
});
