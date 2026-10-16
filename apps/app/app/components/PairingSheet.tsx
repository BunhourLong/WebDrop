import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Text, View } from 'react-native';
import {
  pairingFailedText,
  useSecondsLeft,
  type Pairing,
} from '@webdrop/client';
import { pinSchema, type PeerId, type Pin } from '@shared/events';
import _styles from '@styles';
import PinEntry from './PinEntry';
import PressableScale from './PressableScale';

type Props = {
  pairing: Pairing;
  label: string;
  onRedeemPin: (from: PeerId, pin: Pin) => void;
  onClose: () => void;
};

/** UC-2 as a bottom sheet: show the PIN, type it, or the outcome. */
export default function PairingSheet({
  pairing,
  label,
  onRedeemPin,
  onClose,
}: Props) {
  const [pin, setPin] = useState('');

  // The 4th digit sends it; the cells clear for a retry if it was wrong.
  const type = (next: string) => {
    if (pinSchema.safeParse(next).success) {
      onRedeemPin(pairing.peer, next);
      setPin('');
    } else setPin(next);
  };

  const button = (text: string, onPress: () => void, primary = false) => (
    <PressableScale
      style={[_styles.btn, !primary && _styles.btnGhost]}
      onPress={onPress}
      haptic={primary ? 'impactMedium' : 'impactLight'}
      accessibilityRole="button"
    >
      <Text style={primary ? _styles.btnText : _styles.btnGhostText}>
        {text}
      </Text>
    </PressableScale>
  );

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      {/* edge-to-edge: the window no longer resizes for the keyboard */}
      <KeyboardAvoidingView behavior="padding" style={_styles.modal}>
        <View style={_styles.modalScrim} />
        <View style={_styles.containerModal}>
          {pairing.step === 'showing' ? (
            <>
              <Text style={_styles.modalTitle}>Pair with {label}</Text>
              <Text style={_styles.modalBody}>Type this PIN on {label}.</Text>
              <View style={_styles.pinRow}>
                {[...pairing.pin].map((digit, i) => (
                  <View
                    key={i}
                    style={[_styles.pinCell, _styles.pinCellFilled]}
                  >
                    <Text style={_styles.pinDigit}>{digit}</Text>
                  </View>
                ))}
              </View>
              <Countdown expiresAt={pairing.expiresAt} />
              <View style={_styles.modalActions}>
                {button('Cancel', onClose)}
              </View>
            </>
          ) : pairing.step === 'entering' ? (
            <>
              <Text style={_styles.modalTitle}>{label} wants to pair</Text>
              <Text style={_styles.modalBody}>
                Type the PIN shown on {label}.
              </Text>
              <PinEntry value={pin} onChange={type} />
              {pairing.attemptsLeft ? (
                <Text style={_styles.pinCountdown}>
                  Wrong PIN, {pairing.attemptsLeft} tries left.
                </Text>
              ) : null}
              <View style={_styles.modalActions}>
                {button('Decline', onClose)}
              </View>
            </>
          ) : (
            <>
              <Text style={_styles.modalTitle}>
                {pairing.step === 'paired'
                  ? `Paired with ${label}`
                  : 'Pairing ended'}
              </Text>
              <Text style={_styles.modalBody}>
                {pairing.step === 'paired'
                  ? "It's a trusted device now."
                  : pairingFailedText(pairing.reason, label)}
              </Text>
              <View style={_styles.modalActions}>
                {button('Done', onClose, true)}
              </View>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Countdown({ expiresAt }: { expiresAt: number }) {
  return (
    <Text style={_styles.pinCountdown}>{useSecondsLeft(expiresAt)}s left</Text>
  );
}
