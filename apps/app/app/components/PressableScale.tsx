/**
 * Pressable that shrinks a little while held and springs back on release.
 * `haptic` plays that feedback type on press-in (react-native-haptic-feedback).
 */
import { useRef } from 'react';
import {
  Animated,
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  trigger,
  type HapticFeedbackTypes,
} from 'react-native-haptic-feedback';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type Props = Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle>;
  haptic?: keyof typeof HapticFeedbackTypes;
};

export default function PressableScale({
  haptic,
  style,
  onPressIn,
  onPressOut,
  ...rest
}: Props) {
  const scale = useRef(new Animated.Value(1)).current;
  const springTo = (toValue: number) =>
    Animated.spring(scale, {
      toValue,
      speed: 40,
      bounciness: 6,
      useNativeDriver: true,
    }).start();

  return (
    <AnimatedPressable
      {...rest}
      onPressIn={e => {
        springTo(0.95);
        if (haptic) trigger(haptic);
        onPressIn?.(e);
      }}
      onPressOut={e => {
        springTo(1);
        onPressOut?.(e);
      }}
      style={[style, { transform: [{ scale }] }]}
    />
  );
}
