import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { SessionError, type AuthUser } from '@webdrop/client';
import { environment } from '../../environment';
import { cloud } from '../../services/firebase';
import SignInScreen from './SignInScreen';

const messageOf = (err: unknown) => {
  if (err instanceof SessionError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Try again.';
};

/** Web sign-in: link this guest to Google or email, then back to Settings. */
export default function SignInContainer() {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<AuthUser | null>(
    () => cloud?.session.currentSession() ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const done = (next: AuthUser) => {
    // Pages cached for the old uid must not leak into the new one.
    queryClient.clear();
    setSession(next);
    window.location.hash = '#/settings';
  };

  const run = async (fn: () => Promise<AuthUser>) => {
    setBusy(true);
    setError(undefined);
    try {
      done(await fn());
    } catch (err) {
      console.warn('[auth] sign-in failed', err);
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const google = () => {
    const c = cloud;
    if (!c) return;
    void run(() => c.session.signInWithGoogle());
  };

  const email = (address: string, password: string) => {
    const c = cloud;
    if (!c) return;
    void run(() => c.session.signIn(address, password));
  };

  return (
    <SignInScreen
      configured={Boolean(cloud)}
      googleEnabled={environment.GOOGLE_SIGN_IN}
      session={session}
      busy={busy}
      error={error}
      onGoogle={google}
      onEmail={email}
      onBack={() => {
        window.location.hash = '#/settings';
      }}
    />
  );
}
