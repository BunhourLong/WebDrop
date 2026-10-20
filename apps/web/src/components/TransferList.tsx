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
      <div className="sheet-backdrop" />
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
          <ul className="offer-files">
            {transfer.files.map(f => (
              <li key={f.name}>
                {f.name} · {formatBytes(f.size)}
              </li>
            ))}
          </ul>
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
              const running =
                t.status === 'sending' || t.status === 'receiving';
              return (
                <li key={t.id} className="transfer">
                  <div className="row">
                    <div className="row-body">
                      <p className="name">
                        {t.direction === 'out' ? `To ${who}` : `From ${who}`}
                      </p>
                      <p className="meta">
                        {what} · {size}
                        {' · '}
                        {t.status === 'waiting'
                          ? `waiting for ${who} to accept`
                          : running
                          ? `${Math.floor(t.percent)}% · ${formatBytes(
                              t.speed,
                            )}/s`
                          : OUTCOME[t.status] ?? `Failed (${t.status})`}
                      </p>
                      {running ? (
                        <progress
                          className="progress"
                          max={100}
                          value={t.percent}
                          aria-label={`${what} progress`}
                        />
                      ) : null}
                    </div>
                    {isEnded(t) ? (
                      <button
                        type="button"
                        className="link"
                        onClick={() => onDismiss(t.id)}
                      >
                        clear
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="link"
                        onClick={() => onCancel(t.id)}
                      >
                        cancel
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}
