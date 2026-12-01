import { useEffect, useState, type FormEvent } from 'react';
import {
  isEnded,
  type Pairing,
  type TransferView,
  type TrustedPeers,
} from '@webdrop/client';
import type { Peer, PeerId, Pin } from '@webdrop/shared';
import ConnectionNotice from '../../components/ConnectionNotice';
import NotificationBell from '../../components/NotificationBell';
import PairingPanel from '../../components/PairingPanel';
import QueuedFiles from '../../components/QueuedFiles';
import TransferList from '../../components/TransferList';

/** File transfer (CO-4..9): trusted peers get "send"; offers and progress list. */
export type TransferControls = {
  list: TransferView[];
  onSend: (peer: PeerId, files: File[]) => void;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
  onCancel: (id: string) => void;
  onResume: (id: string) => void;
  onDismiss: (id: string) => void;
};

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
  onRefresh: () => void;
  transfer?: TransferControls;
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
  onRefresh,
  transfer,
}: Props) {
  // The label being typed for your own row; undefined when not editing.
  const [draft, setDraft] = useState<string>();
  // The peer a dragged file hovers over, for the row's drop highlight.
  const [dropPeer, setDropPeer] = useState<PeerId>();
  // Files picked or dropped per peer, held until the user presses send.
  const [queued, setQueued] = useState<Record<PeerId, File[]>>({});
  const queue = (peer: PeerId, files: File[]) =>
    setQueued(q => ({ ...q, [peer]: [...(q[peer] ?? []), ...files] }));

  // §10.3's sheets answer Esc too: a pairing cancels/declines, an offer
  // declines (never accepts — Esc is always the safe exit).
  const firstOffer = transfer?.list.find(t => t.status === 'offered');
  const declineOffer = transfer?.onDecline;
  useEffect(() => {
    if (!pairing && !firstOffer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pairing) onClosePairing(pairing.peer);
      else if (firstOffer) declineOffer?.(firstOffer.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pairing, firstOffer, declineOffer, onClosePairing]);

  const labelOf = (id: string) =>
    peers.find(p => p.id === id)?.label ?? 'Other device';
  const interrupted = transfer?.list.find(t => t.status === 'interrupted');

  const save = (e: FormEvent) => {
    e.preventDefault();
    const label = draft?.trim();
    if (label) onRename(label);
    setDraft(undefined);
  };

  return (
    <main className="screen">
      <header className="title-bar">
        <h1 className="title">WebDrop</h1>
        {transfer ? (
          <NotificationBell
            transfers={transfer.list.filter(isEnded)}
            labelOf={labelOf}
            onDismiss={transfer.onDismiss}
          />
        ) : null}
      </header>
      {pairing ? (
        // §10.3: sheets slide up over the list — the Nearby list stays
        // visible behind, never lost.
        <div className="sheet-layer">
          <div
            className="sheet-backdrop"
            aria-hidden="true"
            onClick={() => onClosePairing(pairing.peer)}
          />
          <div className="sheet">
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
          </div>
        </div>
      ) : null}
      {transfer ? (
        <TransferList
          transfers={transfer.list}
          labelOf={labelOf}
          onAccept={transfer.onAccept}
          onDecline={transfer.onDecline}
          onCancel={transfer.onCancel}
          onResume={transfer.onResume}
        />
      ) : null}
      {!selfId ? (
        // Until the server's first peer list: still connecting.
        <div className="loading" role="status" aria-label="Finding devices">
          <span className="spinner" aria-hidden="true" />
          <p className="hint">Finding devices…</p>
        </div>
      ) : null}
      <section aria-labelledby="devices" hidden={!selfId}>
        <div className="section-label section-title">
          <h2 id="devices">Devices on this network</h2>
          <div className="section-actions">
            <span>{peers.length}</span>
            <button type="button" className="link" onClick={onRefresh}>
              refresh
            </button>
          </div>
        </div>
        {transfer &&
        peers.some(p => p.id !== selfId && trusted[p.deviceUuid]) ? (
          // Report 1 §10.1 (C1): "dropping files on a device row replaces
          // three clicks with one drag." Desktop-only affordance.
          <p className="hint drop-tip">
            Drop files on a device, then press send.
          </p>
        ) : null}
        <ul
          className="list"
          // A stray drop anywhere else must not navigate the page away.
          onDragOver={e => e.preventDefault()}
          onDrop={e => {
            e.preventDefault();
            setDropPeer(undefined);
          }}
        >
          {peers.map(peer => {
            const self = peer.id === selfId;
            const editing = self && draft !== undefined;
            // Your own row is a form, so Enter in the name field saves.
            const Row = self ? 'form' : 'div';
            const sendable = transfer && !self && trusted[peer.deviceUuid];
            const files = (sendable && queued[peer.id]) || [];
            return (
              <li key={peer.id}>
                <Row
                  className={dropPeer === peer.id ? 'row dropping' : 'row'}
                  onSubmit={self ? save : undefined}
                  onDragOver={
                    sendable
                      ? e => {
                          // Required, or the browser never fires drop.
                          e.preventDefault();
                          setDropPeer(peer.id);
                        }
                      : undefined
                  }
                  onDragLeave={
                    sendable
                      ? e => {
                          // Children fire dragleave too; only leaving the
                          // whole row ends the highlight.
                          if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                            setDropPeer(p => (p === peer.id ? undefined : p));
                        }
                      : undefined
                  }
                  onDrop={
                    sendable
                      ? e => {
                          e.preventDefault();
                          setDropPeer(undefined);
                          queue(peer.id, [...e.dataTransfer.files]);
                        }
                      : undefined
                  }
                >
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
                      {/* Figure 28a: the Trusted badge. */}
                      {trusted[peer.deviceUuid] && !self ? (
                        <span className="badge">Trusted</span>
                      ) : null}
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
                  ) : sendable ? (
                    // A trusted peer skips the PIN: pick files, then send.
                    <div className="row-actions">
                      <label className="link file-pick">
                        {files.length ? 'add' : 'send'}
                        <input
                          type="file"
                          multiple
                          aria-label={`Choose files for ${peer.label}`}
                          onChange={e => {
                            queue(peer.id, [...(e.target.files ?? [])]);
                            e.target.value = ''; // the same file can go again
                          }}
                        />
                      </label>
                      {files.length ? (
                        <button
                          type="button"
                          className="link accept"
                          aria-label={`Send ${files.length} file${
                            files.length === 1 ? '' : 's'
                          } to ${peer.label}`}
                          onClick={() => {
                            transfer.onSend(peer.id, files);
                            setQueued(({ [peer.id]: _, ...q }) => q);
                          }}
                        >
                          send
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {/* Last in the row, so it wraps under the actions and a
                      drop on it still lands on the row. */}
                  {files.length ? (
                    <QueuedFiles
                      files={files}
                      onRemove={i =>
                        setQueued(q => ({
                          ...q,
                          [peer.id]: files.filter((_, j) => j !== i),
                        }))
                      }
                    />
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
      {interrupted && transfer ? (
        <ConnectionNotice
          transfer={interrupted}
          who={interrupted.peerLabel ?? labelOf(interrupted.peer)}
          onResume={transfer.onResume}
          onCancel={transfer.onCancel}
        />
      ) : null}
    </main>
  );
}
