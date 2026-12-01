import { useEffect, useRef, useState } from 'react';
import { notifications } from 'ionicons/icons';
import { formatBytes, type TransferView } from '@webdrop/client';

type Props = {
  /** Ended transfers, each one notification. */
  transfers: TransferView[];
  labelOf: (peer: string) => string;
  onDismiss: (id: string) => void;
};

const OUTCOME: Record<string, string> = {
  done: 'Done',
  cancelled: 'Cancelled',
  declined: 'Declined',
  expired: 'Not answered in time',
  // REQ-21: a hash mismatch discards the whole transfer.
  HASH_MISMATCH: '✗ damaged, discarded',
};

/** Home's bell: a count of ended transfers, and a dropdown to clear them. */
export default function NotificationBell({
  transfers,
  labelOf,
  onDismiss,
}: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // A press anywhere outside closes it, as a dropdown does.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const count = transfers.length;
  return (
    <div className="bell" ref={root}>
      <button
        type="button"
        className="bell-button"
        aria-label={`Notifications (${count})`}
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        {/* The Ionicons SVG as a mask, so it takes the text colour. */}
        <span
          className="bell-icon"
          aria-hidden="true"
          style={{ maskImage: `url("${notifications}")` }}
        />
        {count ? (
          <span className="bell-count">{count > 99 ? '99+' : count}</span>
        ) : null}
      </button>
      {open ? (
        <section className="bell-menu" aria-label="Notifications">
          {count ? (
            <ul className="list">
              {transfers.map(t => {
                const who = t.peerLabel ?? labelOf(t.peer);
                const what =
                  t.files.length === 1
                    ? t.files[0].name
                    : `${t.files.length} files`;
                return (
                  // Figure 29f: the result, with each file's verification.
                  <li key={t.id} className="row">
                    <div className="row-body">
                      <p className="name">
                        {t.direction === 'out' ? `To ${who}` : `From ${who}`}
                      </p>
                      <p className="meta">
                        {what} · {formatBytes(t.totalBytes)} ·{' '}
                        {t.status === 'done'
                          ? `✓ ${
                              t.direction === 'in' ? 'received' : 'sent'
                            } and verified`
                          : OUTCOME[t.status] ?? `Failed (${t.status})`}
                      </p>
                      {t.files.length > 1 ? (
                        <ul className="offer-files">
                          {t.files.map(f => (
                            <li key={f.name}>
                              {t.status === 'done' ? '✓' : '✗'} {f.name}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="link"
                      onClick={() => onDismiss(t.id)}
                    >
                      clear
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="hint">No notifications</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
