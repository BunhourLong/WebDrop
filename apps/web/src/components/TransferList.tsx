import { isEnded, type TransferView } from '@webdrop/client';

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

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

/** Incoming offers to answer, and every transfer's progress or outcome. */
export default function TransferList({
  transfers,
  labelOf,
  onAccept,
  onDecline,
  onCancel,
  onDismiss,
}: Props) {
  if (!transfers.length) return null;
  return (
    <section aria-labelledby="transfers">
      <div className="section-label">
        <h2 id="transfers">Transfers</h2>
        <span>{transfers.length}</span>
      </div>
      <ul className="list">
        {transfers.map(t => {
          const who = labelOf(t.peer);
          const what =
            t.files.length === 1
              ? t.files[0].name
              : `${t.files.length} files`;
          const size = formatBytes(t.totalBytes);
          const running = t.status === 'sending' || t.status === 'receiving';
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
                    {t.status === 'offered'
                      ? `${who} wants to send this`
                      : t.status === 'waiting'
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
                {t.status === 'offered' ? (
                  <div className="row-actions">
                    <button
                      type="button"
                      className="link"
                      onClick={() => onAccept(t.id)}
                    >
                      accept
                    </button>
                    <button
                      type="button"
                      className="link"
                      onClick={() => onDecline(t.id)}
                    >
                      decline
                    </button>
                  </div>
                ) : isEnded(t) ? (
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
  );
}
