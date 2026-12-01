import {
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { AuthUser } from '@webdrop/client';
import SignInScreen from './SignInScreen';

afterEach(cleanup);

const signedIn: AuthUser = {
  uid: 'uid-1',
  email: 'alice@webdrop.test',
  displayName: 'Alice',
  photoURL: null,
  isAnonymous: false,
};

const props = () => ({
  configured: true,
  googleEnabled: true,
  session: null as AuthUser | null,
  busy: false,
  error: undefined as string | undefined,
  onGoogle: vi.fn(),
  onEmail: vi.fn(),
  onBack: vi.fn(),
});

test('a guest can continue with Google or email', () => {
  const p = props();
  render(<SignInScreen {...p} />);

  fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
  expect(p.onGoogle).toHaveBeenCalledOnce();

  fireEvent.change(screen.getByLabelText('Email'), {
    target: { value: ' alice@webdrop.test ' },
  });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'password123' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Sign in or create account' }),
  );
  // input[type=email] strips surrounding whitespace itself.
  expect(p.onEmail).toHaveBeenCalledWith('alice@webdrop.test', 'password123');
});

test('busy disables the actions and says so', () => {
  render(<SignInScreen {...props()} busy />);
  const busyButtons = screen.getAllByRole('button', { name: 'Signing in…' });
  expect(busyButtons).toHaveLength(2);
  for (const button of busyButtons)
    expect((button as HTMLButtonElement).disabled).toBe(true);
});

test('a linked account shows who is signed in', () => {
  const p = props();
  render(<SignInScreen {...p} session={signedIn} />);
  expect(screen.getByText('You are signed in')).toBeTruthy();
  expect(screen.getByText('alice@webdrop.test')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to Settings' }));
  expect(p.onBack).toHaveBeenCalledOnce();
});

test('without Google it goes straight to the email form', () => {
  render(<SignInScreen {...props()} googleEnabled={false} />);
  expect(screen.queryByRole('button', { name: /Google/ })).toBeNull();
  expect(screen.getByLabelText('Email')).toBeTruthy();
});

test('without Firebase config it says so instead of offering buttons', () => {
  render(<SignInScreen {...props()} configured={false} />);
  expect(screen.getByText(/Firebase is not configured/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Google/ })).toBeNull();
});
