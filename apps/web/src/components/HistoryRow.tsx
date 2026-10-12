import { historyText, type HistoryEntry } from '@webdrop/client';

type Props = {
  entry: HistoryEntry;
  /** Without it the row isn't a link (the detail page). */
  href?: string;
};

/** One pairing: the device, how it ended, and when. */
export default function HistoryRow({ entry, href }: Props) {
  const at = new Date(entry.at);
  return (
    <a className="row" href={href}>
      <div className="row-body">
        <p className="name">{entry.label}</p>
        <p className="meta">{historyText(entry)}</p>
      </div>
      <time className="time" dateTime={at.toISOString()}>
        {at.toLocaleString()}
      </time>
    </a>
  );
}
