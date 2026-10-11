import { useState, type FormEvent } from 'react';
import type { Peer } from '@webdrop/shared';

type Props = {
  peers: Peer[];
  selfId?: string;
  error?: string;
  onRename: (label: string) => void;
};

export default function HomeScreen({ peers, selfId, error, onRename }: Props) {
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
