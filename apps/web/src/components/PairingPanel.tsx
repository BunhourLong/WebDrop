import { useState, type FormEvent } from 'react';
import {
  pairingFailedText,
  useSecondsLeft,
  type Pairing,
} from '@webdrop/client';
import { pinSchema, type PeerId, type Pin } from '@webdrop/shared';

type Props = {
  pairing: Pairing;
  label: string;
  onRedeemPin: (from: PeerId, pin: Pin) => void;
  onClose: () => void;
};

/** UC-2 on this device: show the PIN, type it, or the outcome. */
export default function PairingPanel({
  pairing,
  label,
  onRedeemPin,
  onClose,
}: Props) {
  const [pin, setPin] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!pinSchema.safeParse(pin).success) return;
    onRedeemPin(pairing.peer, pin);
    setPin('');
  };

  const close = (text: string) => (
    <button type="button" className="link" onClick={onClose}>
      {text}
    </button>
  );

  return (
    <section className="pairing" aria-labelledby="pairing" aria-live="polite">
      {pairing.step === 'showing' ? (
        <>
          <h2 id="pairing">Pair with {label}</h2>
          <p className="meta">Type this PIN on {label}.</p>
          <p className="pin">{pairing.pin}</p>
          <Countdown expiresAt={pairing.expiresAt} />
          {close('cancel')}
        </>
      ) : pairing.step === 'entering' ? (
        <form onSubmit={submit}>
          <h2 id="pairing">{label} wants to pair</h2>
          <p className="meta">Type the PIN shown on {label}.</p>
          <input
            className="input pin"
            aria-label="PIN"
            value={pin}
            onChange={e => setPin(e.target.value.replace(/\D/g, ''))}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={4} // pinSchema
            autoFocus
          />
          {pairing.attemptsLeft ? (
            <p className="note">
              Wrong PIN, {pairing.attemptsLeft} tries left.
            </p>
          ) : null}
          <div className="actions">
            <button type="submit" className="link">
              pair
            </button>
            {close('decline')}
          </div>
        </form>
      ) : pairing.step === 'paired' ? (
        <>
          <h2 id="pairing">Paired with {label}</h2>
          <p className="meta">It's a trusted device now.</p>
          {close('done')}
        </>
      ) : (
        <>
          <h2 id="pairing">Pairing ended</h2>
          <p className="meta">{pairingFailedText(pairing.reason, label)}</p>
          {close('done')}
        </>
      )}
    </section>
  );
}

function Countdown({ expiresAt }: { expiresAt: number }) {
  return <p className="note">{useSecondsLeft(expiresAt)}s left</p>;
}
