import type { TrustedPeers } from '@webdrop/client';

type Props = {
  trusted: TrustedPeers;
  onForget: (peerUuid: string) => void;
};

/** UC-9: the trusted devices, most recently used first; any can be removed. */
export default function SettingsScreen({ trusted, onForget }: Props) {
  const peers = Object.entries(trusted).sort(
    ([, a], [, b]) => b.lastUsedAt - a.lastUsedAt,
  );
  return (
    <main className="screen">
      <h1 className="title">Settings</h1>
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
