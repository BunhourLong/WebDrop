import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import {
  HISTORY_KEY,
  TRUSTED_KEY,
  useRoom,
  type HistoryEntry,
} from '@webdrop/client';
import App from './App';
import { labelFromUserAgent, loadThisDevice } from './device';
import { environment } from './environment';
import { storage } from './services/storage';

const entry: HistoryEntry = {
  kind: 'pairing',
  at: 0,
  deviceUuid: '',
  label: '',
  platform: 'android',
  role: 'sender',
  outcome: 'paired',
};

vi.mock('@webdrop/client', async importOriginal => ({
  ...(await importOriginal<typeof import('@webdrop/client')>()),
  useRoom: vi.fn(),
}));
// Run as a guest whatever apps/web/.env holds; tests never reach Firebase.
vi.mock('./services/firebase', () => ({ cloud: null }));

afterEach(() => {
  cleanup();
  storage.clearAll();
  window.location.hash = '';
});

const room = (rename = vi.fn()) =>
  vi.mocked(useRoom).mockReturnValue({
    peers: [{ ...loadThisDevice(), id: 'me', joinedAt: 0 }],
    selfId: 'me',
    error: undefined,
    link: undefined,
    rename,
    pairing: undefined,
    trusted: {},
    pair: vi.fn(),
    forget: vi.fn(),
    markUsed: vi.fn(),
    redeemPin: vi.fn(),
    closePairing: vi.fn(),
  });

test('joins the room and wires Home to it', () => {
  const rename = vi.fn();
  room(rename);
  render(<App />);

  expect(useRoom).toHaveBeenCalledWith(
    environment.SIGNALLING_URL,
    loadThisDevice(),
    storage,
    undefined, // Firebase is mocked out above, so no cloud hooks
  );
  const home = screen.getByRole('link', { name: 'Home' });
  expect(home.getAttribute('aria-current')).toBe('page');
  const label = labelFromUserAgent(navigator.userAgent);
  expect(screen.getByText(`${label} (you)`)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'edit' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Desk' } });
  fireEvent.submit(screen.getByRole('textbox'));
  expect(rename).toHaveBeenCalledWith('Desk');
});

const go = (hash: string) =>
  act(async () => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });

test('History and a device detail are their own pages', async () => {
  room();
  storage.set(
    HISTORY_KEY,
    JSON.stringify([{ ...entry, deviceUuid: 'pixel', label: 'Pixel' }]),
  );
  render(<App />);

  await go('#/history');
  const link = screen.getByRole('link', { name: 'History' });
  expect(link.getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('heading', { name: 'History' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'WebDrop' })).toBeNull();

  fireEvent.click(screen.getByRole('link', { name: /Pixel/ }));
  await go('#/history/pixel');
  expect(screen.getByRole('heading', { name: 'Pixel' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(window.location.hash).toBe('#/history');
});

test('Home stays in the room, hidden, while another page is open', async () => {
  room();
  render(<App />);

  vi.mocked(useRoom).mockClear();
  await go('#/settings');
  // Still mounted: a removal made here, or by the other device, is synced.
  expect(useRoom).toHaveBeenCalled();
  expect(screen.queryByRole('heading', { name: 'WebDrop' })).toBeNull();

  await go('#/');
  expect(screen.getByRole('heading', { name: 'WebDrop' })).toBeTruthy();
});

test('Settings lists trusted devices and removes one', async () => {
  room();
  storage.set(
    TRUSTED_KEY,
    JSON.stringify({
      'uuid-old': {
        label: 'Old Mac',
        platform: 'macos',
        pairedAt: 1,
        lastUsedAt: 1,
      },
      'uuid-new': {
        label: 'Pixel',
        platform: 'android',
        pairedAt: 2,
        lastUsedAt: 5,
      },
    }),
  );
  render(<App />);

  await go('#/settings');
  const link = screen.getByRole('link', { name: 'Settings' });
  expect(link.getAttribute('aria-current')).toBe('page');
  expect(
    screen.getByRole('link', { name: 'History' }).getAttribute('aria-current'),
  ).toBeNull();
  const names = () =>
    [...screen.getByRole('main').querySelectorAll('.list .name')].map(
      n => n.textContent,
    );
  expect(names()).toEqual(['Pixel', 'Old Mac']); // most recently used first

  fireEvent.click(screen.getByRole('button', { name: 'Remove Pixel' }));
  expect(names()).toEqual(['Old Mac']);
  expect(Object.keys(JSON.parse(storage.getString(TRUSTED_KEY)!))).toEqual([
    'uuid-old',
  ]);

  fireEvent.click(screen.getByRole('button', { name: 'Remove Old Mac' }));
  expect(screen.getByText(/No trusted devices/)).toBeTruthy();
});
