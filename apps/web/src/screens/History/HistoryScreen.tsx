import type { HistoryEntry } from '@webdrop/client';
import HistoryRow from '../../components/HistoryRow';

/** Every pairing attempt and transfer, newest first; a row opens its device. */
export default function HistoryScreen({
  history,
}: {
  history: HistoryEntry[];
}) {
  return (
    <main className="screen">
      <h1 className="title">History</h1>
      <section aria-labelledby="pairings">
        <div className="section-label">
          <h2 id="pairings">Pairings and transfers</h2>
          <span>{history.length}</span>
        </div>
        {history.length ? (
          <ul className="list">
            {history.map((entry, i) => (
              <li key={i}>
                <HistoryRow
                  entry={entry}
                  href={`#/history/${entry.deviceUuid}`}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">No pairings or transfers yet.</p>
        )}
      </section>
    </main>
  );
}
