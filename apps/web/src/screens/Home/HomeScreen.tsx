import { useState, type FormEvent } from 'react';
import type { Pairing, TrustedPeers } from '@webdrop/client';
import type { Peer, PeerId, Pin } from '@webdrop/shared';
import PairingPanel from '../../components/PairingPanel';

type Props = {
  peers: Peer[];
  selfId?: string;
  error?: string;
  pairing?: Pairing;
  trusted: TrustedPeers;
  onRename: (label: string) => void;
  onPair: (peer: PeerId) => void;
  onRedeemPin: (from: PeerId, pin: Pin) => void;
  onClosePairing: (peer: PeerId) => void;
};

export default function HomeScreen({
  peers,
  selfId,
  error,
  pairing,
  trusted,
  onRename,
  onPair,
  onRedeemPin,
  onClosePairing,
}: Props) {
  // The label being typed for your own row; undefined when not editing.
  const [draft, setDraft] = useState<string>();

  const save = (e: FormEvent) => {
    e.preventDefault();
    const label = draft?.trim();
    if (label) onRename(label);
    setDraft(undefined);
  };

  return (
    <main className="screen">
      <h1 className="title">WebDrop</h1>
      {pairing ? (
        <PairingPanel
          key={pairing.peer} // a new peer starts with an empty PIN field
          pairing={pairing}
          // The peer may already be gone (`left`).
          label={
            peers.find(p => p.id === pairing.peer)?.label ?? 'Other device'
          }
          onRedeemPin={onRedeemPin}
          onClose={() => onClosePairing(pairing.peer)}
        />
      ) : null}
      <section aria-labelledby="devices">
        <div className="section-label">
          <h2 id="devices">Devices on this network</h2>
          <span>{peers.length}</span>
        </div>
        <ul className="list">
          {peers.map(peer => {
            const self = peer.id === selfId;
            const editing = self && draft !== undefined;
            // Your own row is a form, so Enter in the name field saves.
            const Row = self ? 'form' : 'div';
            return (
              <li key={peer.id}>
                <Row className="row" onSubmit={self ? save : undefined}>
                  <div className="row-body">
                    {editing ? (
                      <input
                        className="input"
                        aria-label="Device name"
                        value={draft}
                        onChange={e => setDraft(e.target.value)}
                        maxLength={40} // labelSchema, DESIGN CO-10
                        autoFocus
                      />
                    ) : (
                      <p className="name">
                        {peer.label}
                        {self ? ' (you)' : ''}
                      </p>
                    )}
                    <p className="meta">
                      {peer.platform} · {peer.clientKind}
                      {trusted[peer.deviceUuid] && !self ? ' · trusted' : ''}
                    </p>
                  </div>
                  {/* Keyed apart: if React reused the edit button and flipped
                      its type, the same click would submit the form. */}
                  {editing ? (
                    <button key="save" type="submit" className="link">
                      save
                    </button>
                  ) : self ? (
                    <button
                      key="edit"
                      type="button"
                      className="link"
                      onClick={() => setDraft(peer.label)}
                    >
                      edit
                    </button>
                  ) : selfId && !pairing && !trusted[peer.deviceUuid] ? (
                    <button
                      type="button"
                      className="link"
                      onClick={() => onPair(peer.id)}
                    >
                      pair
                    </button>
                  ) : null}
                </Row>
              </li>
            );
          })}
        </ul>
      </section>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
    </main>
  );
}
