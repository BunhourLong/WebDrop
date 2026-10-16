import { Text, TextInput, View } from 'react-native';
import _styles from '@styles';

type Props = {
  value: string;
  onChange: (pin: string) => void;
};

const CELLS = [0, 1, 2, 3]; // pinSchema: 4 digits

/**
 * Four PIN cells with one transparent input on top: a tap anywhere focuses
 * it, and paste / SMS autofill fill every cell at once.
 */
export default function PinEntry({ value, onChange }: Props) {
  return (
    <View style={_styles.pinRow}>
      {CELLS.map(i => (
        <View
          key={i}
          style={[
            _styles.pinCell,
            value[i] !== undefined && _styles.pinCellFilled,
            i === value.length && _styles.pinCellCurrent,
          ]}
        >
          <Text style={_styles.pinDigit}>{value[i] ?? ''}</Text>
        </View>
      ))}
      <TextInput
        value={value}
        onChangeText={text =>
          onChange(text.replace(/\D/g, '').slice(0, CELLS.length))
        }
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={CELLS.length}
        autoFocus
        caretHidden
        accessibilityLabel="PIN"
        style={_styles.pinInput}
      />
    </View>
  );
}
