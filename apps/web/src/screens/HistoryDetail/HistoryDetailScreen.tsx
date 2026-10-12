import type { HistoryEntry } from '@webdrop/client';
import HistoryRow from '../../components/HistoryRow';

type Props = {
  /** One device's entries, newest first. */
  entries: HistoryEntry[];
  onBack: () => void;
};

/** Everything that happened with one device. */
// TODO(GOAL 3.2): list the files sent / received with this device here once
// transfer lands (`kind: 'transfer'` history entries).
export default function HistoryDetailScreen({ entries, onBack }: Props) {
  return (
    <main className="screen">
      <button type="button" className="link back" onClick={onBack}>
        Back
      </button>
      <h1 className="title">{entries[0]?.label ?? 'Unknown device'}</h1>
      {entries[0] ? <p className="meta gutter">{entries[0].platform}</p> : null}
      <section aria-labelledby="pairings">
        <div className="section-label">
          <h2 id="pairings">Pairings</h2>
          <span>{entries.length}</span>
        </div>
        <ul className="list">
          {entries.map((entry, i) => (
            <li key={i}>
              <HistoryRow entry={entry} />
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
