type Props = {
  value: string;
  onChange: (pin: string) => void;
};

const BOXES = [0, 1, 2, 3]; // pinSchema: 4 digits

/**
 * Four PIN boxes drawn over one real input, so typing, paste and one-time-code
 * autofill all work and screen readers see a single "PIN" field.
 */
export default function PinBoxes({ value, onChange }: Props) {
  return (
    <div className="pin-boxes">
      {BOXES.map(i => (
        <span
          key={i}
          aria-hidden="true"
          className={[
            'pin-box',
            value[i] ? 'filled' : '',
            i === value.length ? 'current' : '',
          ].join(' ')}
        >
          {value[i] ?? ''}
        </span>
      ))}
      <input
        className="pin-input"
        aria-label="PIN"
        value={value}
        onChange={e =>
          onChange(e.target.value.replace(/\D/g, '').slice(0, BOXES.length))
        }
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={BOXES.length}
        autoFocus
      />
    </div>
  );
}
