import type { TrustedPeers } from '@webdrop/client';
import type { DeviceIdentity } from '@webdrop/shared/firestore';

export type Account = {
  signedIn: boolean;
  email: string | null;
  name: string | null;
  devices: DeviceIdentity[];
  devicesLoading: boolean;
  /** This browser's device doc, marked in the account's device list. */
  localDeviceUuid?: string;
  onSignOut(): void;
};

type Props = {
  trusted: TrustedPeers;
  onForget: (peerUuid: string) => void;
  account: Account;
};

/** UC-9 trusted devices, plus the signed-in account and its devices. */
export default function SettingsScreen({ trusted, onForget, account }: Props) {
  const peers = Object.entries(trusted).sort(
    ([, a], [, b]) => b.lastUsedAt - a.lastUsedAt,
  );
  return (
    <main className="screen">
      <h1 className="title">Settings</h1>

      <section aria-labelledby="account">
        <div className="section-label">
          <h2 id="account">Account</h2>
        </div>
        {account.signedIn ? (
          <div className="row">
            <div className="row-body">
              <p className="name">
                {account.name || account.email || 'Signed in'}
              </p>
              <p className="meta">{account.email ?? 'No email'}</p>
            </div>
            <button
              type="button"
              className="link"
              onClick={account.onSignOut}
            >
              sign out
            </button>
          </div>
        ) : (
          <div className="row">
            <div className="row-body">
              <p className="name">Guest</p>
              <p className="meta">
                Sign in to keep devices and history across devices.
              </p>
            </div>
            <a className="link" href="#/signin">
              sign in
            </a>
          </div>
        )}
      </section>

      {account.signedIn ? (
        <section aria-labelledby="account-devices">
          <div className="section-label">
            <h2 id="account-devices">Devices on this account</h2>
            <span>{account.devices.length}</span>
          </div>
          {account.devices.length ? (
            <ul className="list">
              {account.devices.map(device => (
                <li key={device.deviceUuid}>
                  <div className="row">
                    <div className="row-body">
                      <p className="name">
                        {device.label}
                        {device.deviceUuid === account.localDeviceUuid ? (
                          <span className="badge">This device</span>
                        ) : null}
                      </p>
                      <p className="meta">
                        {device.platform} · last seen{' '}
                        {new Date(device.lastSeenAt).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">
              {account.devicesLoading
                ? 'Loading devices…'
                : 'No devices on this account yet.'}
            </p>
          )}
        </section>
      ) : null}

      <section aria-labelledby="trusted">
        <div className="section-label">
          <h2 id="trusted">Trusted devices</h2>
          <span>{peers.length}</span>
        </div>
        {peers.length ? (
          <ul className="list">
            {peers.map(([uuid, peer]) => (
              <li key={uuid}>
                <div className="row">
                  <div className="row-body">
                    <p className="name">{peer.label}</p>
                    <p className="meta">
                      {peer.platform} · paired{' '}
                      {new Date(peer.pairedAt).toLocaleDateString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="link"
                    aria-label={`Remove ${peer.label}`}
                    onClick={() => onForget(uuid)}
                  >
                    remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">
            No trusted devices. Pair with one on Home and it shows here.
          </p>
        )}
        <p className="hint">
          A removed device needs a new PIN the next time you pair.
        </p>
      </section>
    </main>
  );
}
