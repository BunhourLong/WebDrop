import { useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import {
  formatBytes,
  isEnded,
  useSecondsLeft,
  type TransferView,
} from '@webdrop/client';

type Props = {
  transfers: TransferView[];
  labelOf: (peer: string) => string;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
  onCancel: (id: string) => void;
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

/** UC-10's happy ending gets one burst, in the app's palette. Off when the
 * user prefers reduced motion. */
function celebrate() {
  // jsdom has no matchMedia; there, motion is fine and the canvas is the
  // mocked no-op.
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  confetti({
    particleCount: 90,
    spread: 70,
    origin: { y: 0.7 },
    colors: ['#8a3b1f', '#d9d1c4', '#1f1b16'],
  });
}

const running = (t: TransferView) =>
  t.status === 'sending' || t.status === 'receiving';

/** Bytes that have crossed the wire so far. */
const doneBytes = (t: TransferView) =>
  Math.round((t.percent / 100) * t.totalBytes);

/** "–2 min left" from the smoothed speed; hidden until there is a speed. */
const timeLeft = (t: TransferView): string | undefined => {
  const seconds = (t.totalBytes - doneBytes(t)) / t.speed;
  if (!isFinite(seconds) || seconds < 1) return undefined;
  return seconds < 60
    ? `–${Math.round(seconds)}s left`
    : `–${Math.round(seconds / 60)} min left`;
};

/** Files go in order, so the current one is where the cumulative sizes pass
 * the bytes received so far. */
const currentFile = (t: TransferView): string | undefined => {
  const done = doneBytes(t);
  let seen = 0;
  for (const f of t.files) {
    seen += f.size;
    if (done < seen) return f.name;
  }
  return t.files[t.files.length - 1]?.name;
};

/** Report 1 Figure 29d: the incoming offer as a sheet over the Nearby list —
 * device, each file with its size, the expiry countdown, one tap to answer. */
function OfferSheet({
  offers,
  labelOf,
  onAccept,
  onDecline,
}: {
  offers: TransferView[];
  labelOf: (peer: string) => string;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
}) {
  return (
    <div className="sheet-layer">
      {/* Tapping outside is Esc's twin: the safe exit — decline, not accept. */}
      <div
        className="sheet-backdrop"
        aria-hidden="true"
        onClick={() => offers.forEach(t => onDecline(t.id))}
      />
      <div className="sheet" role="region" aria-labelledby="offers">
        <h2 id="offers" className="sheet-title">
          Incoming
        </h2>
        {offers.map(t => (
          <OfferCard
            key={t.id}
            transfer={t}
            labelOf={labelOf}
            onAccept={onAccept}
            onDecline={onDecline}
          />
        ))}
      </div>
    </div>
  );
}

function OfferCard({
  transfer,
  labelOf,
  onAccept,
  onDecline,
}: {
  transfer: TransferView;
  labelOf: (peer: string) => string;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
}) {
  const secondsLeft = useSecondsLeft(transfer.expiresAt ?? 0);
  const who = labelOf(transfer.peer);
  return (
    <div className="offer">
      <div className="row">
        <div className="row-body">
          <p className="name">From {who}</p>
          <p className="meta">
            {transfer.files.length === 1
              ? transfer.files[0].name
              : `${transfer.files.length} files`}{' '}
            · {formatBytes(transfer.totalBytes)}
          </p>
          {/* One file already names itself in the meta line. */}
          {transfer.files.length > 1 ? (
            <ul className="offer-files">
              {transfer.files.map(f => (
                <li key={f.name}>
                  {f.name} · {formatBytes(f.size)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="link accept"
            onClick={() => onAccept(transfer.id)}
          >
            accept
          </button>
          <button
            type="button"
            className="link"
            onClick={() => onDecline(transfer.id)}
          >
            decline
          </button>
        </div>
      </div>
      <p className="meta">expires in {secondsLeft}s</p>
    </div>
  );
}

/** Incoming offers to answer as sheets; every other transfer's progress or
 * outcome stays in the list, so the Nearby list is never lost (§10.3). */
export default function TransferList({
  transfers,
  labelOf,
  onAccept,
  onDecline,
  onCancel,
  onDismiss,
}: Props) {
  const offers = transfers.filter(t => t.status === 'offered');
  const rest = transfers.filter(t => t.status !== 'offered');

  // One burst per transfer, the moment it lands verified.
  const celebrated = useRef(new Set<string>());
  useEffect(() => {
    for (const t of transfers)
      if (t.status === 'done' && !celebrated.current.has(t.id)) {
        celebrated.current.add(t.id);
        celebrate();
      }
  }, [transfers]);

  return (
    <>
      {offers.length ? (
        <OfferSheet
          offers={offers}
          labelOf={labelOf}
          onAccept={onAccept}
          onDecline={onDecline}
        />
      ) : null}
      {rest.length ? (
        <section aria-labelledby="transfers">
          <div className="section-label">
            <h2 id="transfers">Transfers</h2>
            <span>{rest.length}</span>
          </div>
          <ul className="list">
            {rest.map(t => {
              const who = labelOf(t.peer);
              const what =
                t.files.length === 1
                  ? t.files[0].name
                  : `${t.files.length} files`;
              const size = formatBytes(t.totalBytes);
              return (
                <li key={t.id} className="transfer">
                  {running(t) ? (
                    // Figure 29e: big percentage, bytes of bytes, speed, time
                    // left, the file being moved, and a way out.
                    <div className="row transfer-card">
                      <span className="percent">
                        {Math.floor(t.percent)}
                        <small>%</small>
                      </span>
                      <div className="row-body">
                        <p className="name">
                          {t.direction === 'out' ? `To ${who}` : `From ${who}`}
                        </p>
                        <p className="meta">
                          {formatBytes(doneBytes(t))} of {size} ·{' '}
                          {formatBytes(t.speed)}/s
                          {timeLeft(t) ? ` · ${timeLeft(t)}` : ''}
                        </p>
                        <p className="meta">{currentFile(t)}</p>
                        <progress
                          className="progress"
                          max={100}
                          value={t.percent}
                          aria-label={`${what} progress`}
                        />
                      </div>
                      <button
                        type="button"
                        className="link"
                        onClick={() => onCancel(t.id)}
                      >
                        cancel
                      </button>
                    </div>
                  ) : isEnded(t) ? (
                    // Figure 29f: the result, with each file's verification.
                    <div className="row">
                      <div className="row-body">
                        <p className="name">
                          {t.direction === 'out' ? `To ${who}` : `From ${who}`}
                        </p>
                        <p className="meta">
                          {what} · {size} ·{' '}
                          {t.status === 'done'
                            ? `✓ ${t.direction === 'in' ? 'received' : 'sent'} and verified`
                            : (OUTCOME[t.status] ?? `Failed (${t.status})`)}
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
                    </div>
                  ) : (
                    // Waiting on the other side to answer; cancellable.
                    <div className="row">
                      <div className="row-body">
                        <p className="name">
                          {t.direction === 'out' ? `To ${who}` : `From ${who}`}
                        </p>
                        <p className="meta">
                          {what} · {size} · waiting for {who} to accept
                        </p>
                      </div>
                      <button
                        type="button"
                        className="link"
                        onClick={() => onCancel(t.id)}
                      >
                        cancel
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}
