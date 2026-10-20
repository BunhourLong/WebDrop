import { formatBytes } from '@webdrop/client';

type Props = {
  files: File[];
  onRemove: (index: number) => void;
};

/** Files picked or dropped for a device, not sent yet; × takes one back. */
export default function QueuedFiles({ files, onRemove }: Props) {
  return (
    <ul className="queued">
      {files.map((f, i) => (
        // Index key: the same file may be queued twice.
        <li key={i}>
          <span className="queued-name">{f.name}</span>
          <span className="queued-size">{formatBytes(f.size)}</span>
          <button
            type="button"
            className="unqueue"
            aria-label={`Remove ${f.name}`}
            onClick={() => onRemove(i)}
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M3 3l6 6M9 3l-6 6" />
            </svg>
          </button>
        </li>
      ))}
    </ul>
  );
}
