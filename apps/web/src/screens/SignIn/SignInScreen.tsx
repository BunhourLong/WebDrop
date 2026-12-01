import { useState, type FormEvent } from 'react';
import type { AuthUser } from '@webdrop/client';

type Props = {
  /** False when the web build has no Firebase config. */
  configured: boolean;
  /** True only when the Google provider is enabled in Firebase. */
  googleEnabled: boolean;
  session: AuthUser | null;
  busy: boolean;
  error?: string;
  onGoogle(): void;
  onEmail(email: string, password: string): void;
  onBack(): void;
};

/**
 * The web sign-in screen: a guest links to Google or email without losing
 * the account it already has. Native has its own screen.
 */
export default function SignInScreen({
  configured,
  googleEnabled,
  session,
  busy,
  error,
  onGoogle,
  onEmail,
  onBack,
}: Props) {
  // Without Google there is only one form, so show it straight away.
  const [emailMode, setEmailMode] = useState(!googleEnabled);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    onEmail(email, password);
  };

  if (session && !session.isAnonymous) {
    return (
      <main className="screen">
        <h1 className="title">Account</h1>
        <section className="auth" aria-labelledby="signed-in">
          <h2 id="signed-in" className="name">
            You are signed in
          </h2>
          <p className="meta">{session.email ?? session.uid}</p>
          <button type="button" className="auth-button" onClick={onBack}>
            Back to Settings
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="screen">
      <h1 className="title">Sign in</h1>
      <section className="auth" aria-labelledby="sign-in">
        <p id="sign-in" className="meta">
          Keep your devices, trusted pairs and transfer history with you. This
          device is a guest until you sign in.
        </p>

        {!configured ? (
          <p className="error">
            Firebase is not configured in this build. Add the VITE_FIREBASE_*
            values to apps/web/.env and restart the dev server.
          </p>
        ) : (
          <>
            {googleEnabled ? (
              <div className="auth-actions">
                <button
                  type="button"
                  className="auth-button primary"
                  onClick={onGoogle}
                  disabled={busy}
                >
                  {busy ? 'Signing in…' : 'Continue with Google'}
                </button>
                {!emailMode ? (
                  <button
                    type="button"
                    className="auth-button"
                    onClick={() => setEmailMode(true)}
                    disabled={busy}
                  >
                    Continue with email
                  </button>
                ) : null}
              </div>
            ) : null}

            {emailMode || !googleEnabled ? (
              <form className="auth-form" onSubmit={submit}>
                <label className="meta" htmlFor="signin-email">
                  Email
                </label>
                <input
                  id="signin-email"
                  className="input"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  disabled={busy}
                  required
                />
                <label className="meta" htmlFor="signin-password">
                  Password
                </label>
                <input
                  id="signin-password"
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  disabled={busy}
                  required
                  minLength={6}
                />
                <button
                  type="submit"
                  className="auth-button primary"
                  disabled={busy}
                >
                  {busy ? 'Signing in…' : 'Sign in or create account'}
                </button>
                {googleEnabled ? (
                  <button
                    type="button"
                    className="link"
                    onClick={() => setEmailMode(false)}
                    disabled={busy}
                  >
                    use Google instead
                  </button>
                ) : null}
              </form>
            ) : null}
          </>
        )}

        {error ? (
          <p role="alert" className="error">
            {error}
          </p>
        ) : null}

        <button type="button" className="link" onClick={onBack}>
          back to settings
        </button>
      </section>
    </main>
  );
}
