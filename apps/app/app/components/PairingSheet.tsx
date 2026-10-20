import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  pairingFailedText,
  useSecondsLeft,
  type Pairing,
} from '@webdrop/client';
import { pinSchema, type PeerId, type Pin } from '@shared/events';
import _styles from '@styles';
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

  const submit = () => {
    if (!pinSchema.safeParse(pin).success) return;
    onRedeemPin(pairing.peer, pin);
    setPin('');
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
        <Pressable
          style={_styles.modalScrim}
          accessibilityLabel="Close"
          onPress={onClose}
        />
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
                    <Text style={_styles.pinDigit} maxFontSizeMultiplier={1.2}>
                      {digit}
                    </Text>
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
              <TextInput
                value={pin}
                onChangeText={text => setPin(text.replace(/\D/g, ''))}
                onSubmitEditing={submit}
                keyboardType="number-pad"
                maxLength={4} // pinSchema
                autoFocus
                accessibilityLabel="PIN"
                maxFontSizeMultiplier={1.2} // the digits must fit their cells
                style={[_styles.input, _styles.pinDigit, _styles.textCenter]}
              />
              {pairing.attemptsLeft ? (
                <Text style={_styles.pinCountdown}>
                  Wrong PIN, {pairing.attemptsLeft} tries left.
                </Text>
              ) : null}
              <View style={_styles.modalActions}>
                {button('Pair', submit, true)}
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
