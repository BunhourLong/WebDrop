import type { TransferEntry } from '@webdrop/client';
import HistoryRow, { historyHref } from '../../components/HistoryRow';

/** Every transfer, newest first; a row opens its files. */
export default function HistoryScreen({
  history,
}: {
  history: TransferEntry[];
}) {
  return (
    <main className="screen">
      <h1 className="title">History</h1>
      <section aria-labelledby="transfers">
        <div className="section-label section-title">
          <h2 id="transfers">Transfers</h2>
          <span>{history.length}</span>
        </div>
        {history.length ? (
          <ul className="list">
            {history.map((entry, i) => (
              <li key={i}>
                <HistoryRow entry={entry} href={historyHref(entry)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">No transfers yet.</p>
        )}
      </section>
    </main>
  );
}
