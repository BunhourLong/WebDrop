import { historyText, type TransferEntry } from '@webdrop/client';
import { historyWho } from '../../components/HistoryRow';
import { formatBytes } from '../../format';

type Props = {
  /** Undefined when the id isn't in this device's history. */
  transfer?: TransferEntry;
  onBack: () => void;
};

/** One transfer: who with, how it ended, each file's size, and the total. */
export default function TransferDetailScreen({ transfer, onBack }: Props) {
  const back = (
    <button type="button" className="link back" onClick={onBack}>
      Back
    </button>
  );
  if (!transfer) {
    return (
      <main className="screen">
        {back}
        <h1 className="title">Transfer not found</h1>
        <p className="hint">It may have been cleared from this device.</p>
      </main>
    );
  }
  const at = new Date(transfer.at);
  const moved = transfer.outcome === 'completed';
  const total = moved
    ? transfer.direction === 'sent'
      ? 'Total sent'
      : 'Total received'
    : 'Total offered';
  return (
    <main className="screen">
      {back}
      <h1 className="title">{historyWho(transfer)}</h1>
      <p className="meta gutter">
        {historyText(transfer)} ·{' '}
        <time dateTime={at.toISOString()}>{at.toLocaleString()}</time>
      </p>
      <section aria-labelledby="files">
        <div className="section-label">
          <h2 id="files">Files</h2>
          <span>{transfer.files.length}</span>
        </div>
        <ul className="list">
          {transfer.files.map((file, i) => (
            <li key={i}>
              <div className="row">
                <div className="row-body">
                  <p className="name">{file.name}</p>
                </div>
                <span className="time">{formatBytes(file.sizeBytes)}</span>
              </div>
            </li>
          ))}
          <li>
            <div className="row total">
              <div className="row-body">
                <p className="name">{total}</p>
              </div>
              <span className="time" aria-label={total}>
                {formatBytes(transfer.totalBytes)}
              </span>
            </div>
          </li>
        </ul>
      </section>
    </main>
  );
}
