import { formatBytes, type TransferView } from '@webdrop/client';

type Props = {
  transfer: TransferView;
  /** The peer's label, or "Other device". */
  who: string;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
};

/**
 * Figure 29g: the channel dropped mid-transfer. A fixed notice, not just a
 * row in the list, so it is seen even when the transfer is below the fold.
 */
export default function ConnectionNotice({
  transfer,
  who,
  onResume,
  onCancel,
}: Props) {
  const out = transfer.direction === 'out';
  return (
    <div className="connection-notice" role="alert" aria-live="assertive">
      <div className="row-body">
        <p className="name">Connection lost</p>
        <p className="meta">
          {out ? `Retrying to ${who}` : `Waiting for ${who} to reconnect`} ·{' '}
          {Math.floor(transfer.percent)}% ·{' '}
          {formatBytes(transfer.totalBytes)}
        </p>
      </div>
      <div className="row-actions">
        {out ? (
          <button
            type="button"
            className="link accept"
            onClick={() => onResume(transfer.id)}
          >
            resume
          </button>
        ) : null}
        <button
          type="button"
          className="link"
          onClick={() => onCancel(transfer.id)}
        >
          cancel
        </button>
      </div>
    </div>
  );
}
