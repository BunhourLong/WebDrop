import type { TransferEntry } from '@webdrop/client';
import HistoryRow, { historyHref } from '../../components/HistoryRow';

type Props = {
  /** One device's entries, newest first. */
  entries: TransferEntry[];
  onBack: () => void;
};

/** The transfers with one device; a row opens its files. */
export default function HistoryDetailScreen({ entries, onBack }: Props) {
  return (
    <main className="screen">
      <button type="button" className="link back" onClick={onBack}>
        Back
      </button>
      <h1 className="title">{entries[0]?.label ?? 'Unknown device'}</h1>
      {entries[0] ? <p className="meta gutter">{entries[0].platform}</p> : null}
      <section aria-labelledby="transfers">
        <div className="section-label section-title">
          <h2 id="transfers">Transfers</h2>
          <span>{entries.length}</span>
        </div>
        <ul className="list">
          {entries.map((entry, i) => (
            <li key={i}>
              <HistoryRow entry={entry} href={historyHref(entry)} />
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
