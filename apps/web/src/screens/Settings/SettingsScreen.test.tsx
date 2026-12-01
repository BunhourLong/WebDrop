import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { TrustedPeers } from '@webdrop/client';
import SettingsScreen, { type Account } from './SettingsScreen';

afterEach(cleanup);

const trusted: TrustedPeers = {
  'uuid-peer': {
    label: 'Pixel',
    platform: 'android',
    pairedAt: 0,
    lastUsedAt: 1,
  },
};

const account = (over: Partial<Account> = {}): Account => ({
  signedIn: false,
  email: null,
  name: null,
  devices: [],
  devicesLoading: false,
  localDeviceUuid: 'uuid-me',
  onSignOut: vi.fn(),
  ...over,
});

test('a guest is offered sign in', () => {
  render(<SettingsScreen trusted={{}} onForget={vi.fn()} account={account()} />);
  expect(screen.getByText('Guest')).toBeTruthy();
  expect(
    screen.getByRole('link', { name: 'sign in' }).getAttribute('href'),
  ).toBe('#/signin');
});

test('a signed-in account lists its devices and can sign out', () => {
  const a = account({
    signedIn: true,
    email: 'alice@webdrop.test',
    name: 'Alice',
    devices: [
      {
        deviceUuid: 'uuid-me',
        label: 'Chrome on Linux',
        platform: 'linux',
        createdAt: 0,
        lastSeenAt: 0,
      },
      {
        deviceUuid: 'uuid-other',
        label: 'Pixel 8',
        platform: 'android',
        createdAt: 0,
        lastSeenAt: 0,
      },
    ],
  });
  render(<SettingsScreen trusted={trusted} onForget={vi.fn()} account={a} />);

  expect(screen.getByText('Alice')).toBeTruthy();
  expect(screen.getByText('alice@webdrop.test')).toBeTruthy();
  expect(screen.getByText('Chrome on Linux')).toBeTruthy();
  expect(screen.getByText('Pixel 8')).toBeTruthy();
  expect(screen.getByText('This device')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'sign out' }));
  expect(a.onSignOut).toHaveBeenCalledOnce();
});

test('trusted devices still remove one', () => {
  const onForget = vi.fn();
  render(
    <SettingsScreen trusted={trusted} onForget={onForget} account={account()} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Remove Pixel' }));
  expect(onForget).toHaveBeenCalledWith('uuid-peer');
});
