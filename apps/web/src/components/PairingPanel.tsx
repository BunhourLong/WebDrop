import { useEffect, useRef, useState } from 'react';
import {
  pairingFailedText,
  useSecondsLeft,
  type Pairing,
} from '@webdrop/client';
import { pinSchema, type PeerId, type Pin } from '@webdrop/shared';
import PinBoxes from './PinBoxes';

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
  // §10.1: wrong-PIN feedback in place — the boxes shake when the server
  // answers, which shows up here as the tries appearing or going down.
  const [shake, setShake] = useState(false);
  const triesNow = pairing.step === 'entering' ? pairing.attemptsLeft : undefined;
  const lastTries = useRef(triesNow);

  useEffect(() => {
    const now = pairing.step === 'entering' ? pairing.attemptsLeft : undefined;
    const wrong =
      now !== undefined &&
      (lastTries.current === undefined || now < lastTries.current);
    lastTries.current = now;
    if (!wrong) return;
    setShake(true);
    const timer = setTimeout(() => setShake(false), 350);
    return () => clearTimeout(timer);
  }, [pairing]);

  // The 4th digit sends it; the boxes clear for a retry if it was wrong.
  const type = (next: string) => {
    if (pinSchema.safeParse(next).success) {
      onRedeemPin(pairing.peer, next);
      setPin('');
    } else setPin(next);
  };

  const close = (text: string) => (
    <button type="button" className="link" onClick={onClose}>
      {text}
    </button>
  );

  return (
    <section
      className={shake ? 'pairing shake' : 'pairing'}
      aria-labelledby="pairing"
      aria-live="polite"
    >
      {pairing.step === 'showing' ? (
        <>
          <h2 id="pairing">Pair with {label}</h2>
          <p className="meta">Type this PIN on {label}.</p>
          <p className="pin">{pairing.pin}</p>
          <Countdown expiresAt={pairing.expiresAt} />
          {close('cancel')}
        </>
      ) : pairing.step === 'entering' ? (
        <>
          <h2 id="pairing">{label} wants to pair</h2>
          <p className="meta">Type the PIN shown on {label}.</p>
          <PinBoxes value={pin} onChange={type} />
          {pairing.attemptsLeft ? (
            <p className="note">
              Wrong PIN, {pairing.attemptsLeft} tries left.
            </p>
          ) : null}
          {close('decline')}
        </>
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
