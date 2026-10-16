import { historyText, type HistoryEntry } from '@webdrop/client';

type Props = {
  entry: HistoryEntry;
  /** Without it the row isn't a link (the transfer's own page). */
  href?: string;
};

/** Where a row opens: a transfer its files, a pairing its device. */
export const historyHref = (entry: HistoryEntry) =>
  entry.kind === 'transfer'
    ? `#/history/transfer/${entry.id}`
    : `#/history/${entry.deviceUuid}`;

/** Who a row is with: a transfer says which way, a pairing just the device. */
export const historyWho = (entry: HistoryEntry) =>
  entry.kind === 'transfer'
    ? `${entry.direction === 'sent' ? 'To' : 'From'} ${entry.label}`
    : entry.label;

/** One pairing or transfer: who with, how it ended, and when. */
export default function HistoryRow({ entry, href }: Props) {
  const at = new Date(entry.at);
  return (
    <a className="row" href={href}>
      <div className="row-body">
        <p className="name">{historyWho(entry)}</p>
        <p className="meta">{historyText(entry)}</p>
      </div>
      <time className="time" dateTime={at.toISOString()}>
        {at.toLocaleString()}
      </time>
    </a>
  );
}
