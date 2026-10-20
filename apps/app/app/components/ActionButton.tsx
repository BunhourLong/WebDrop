import { Text } from 'react-native';
import _styles from '@styles';
import PressableScale from './PressableScale';

type Props = {
  label: string;
  onPress: () => void;
  /** primary (Pair, Send) presses with a firmer haptic. */
  variant?: 'primary' | 'secondary' | 'destructive';
  /** What a screen reader says, when `label` alone is unclear. */
  accessibilityLabel?: string;
};

// 36 high; the slop makes the touch area the 48 the HIG asks for.
const SLOP = { top: 6, bottom: 6, left: 6, right: 6 };

/**
 * A row action: an underlined text link (the app's original look), sized to
 * read and to tap. `variant` sets the press feedback.
 */
export default function ActionButton({
  label,
  onPress,
  variant = 'secondary',
  accessibilityLabel,
}: Props) {
  return (
    <PressableScale
      style={_styles.action}
      onPress={onPress}
      hitSlop={SLOP}
      haptic={variant === 'primary' ? 'impactMedium' : 'impactLight'}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <Text
        // Grows with the phone's text size, but not past what a row holds.
        maxFontSizeMultiplier={1.6}
        style={_styles.actionText}
      >
        {label}
      </Text>
    </PressableScale>
  );
}
