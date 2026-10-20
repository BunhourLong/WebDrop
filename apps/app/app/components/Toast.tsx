import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@react-native-vector-icons/ionicons/static';
import _styles, { colors } from '@styles';

/** How long a toast stays up. */
export const TOAST_MS = 2500;
/** The slide back up before it goes. */
const EXIT_MS = 220;

type Props = {
  /** Shown while set; `onHide` clears it after TOAST_MS. */
  message?: string;
  /** success: a green tick; error: an accent ✗; neutral: a gray dash. */
  kind?: 'success' | 'error' | 'neutral';
  onHide: () => void;
};

/**
 * A success confirmation at the top of the screen: drops in with a spring,
 * the tick pops a beat later, then it slides away by itself. Reduce Motion
 * gets a plain fade.
 */
export default function Toast({ message, kind = 'success', onHide }: Props) {
  const insets = useSafeAreaInsets();
  const enter = useRef(new Animated.Value(0)).current;
  const tick = useRef(new Animated.Value(0)).current;
  const [calm, setCalm] = useState(false);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setCalm)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!message) return;
    AccessibilityInfo.announceForAccessibility(message);
    enter.setValue(0);
    tick.setValue(calm ? 1 : 0);
    if (calm) {
      Animated.timing(enter, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }).start();
    } else {
      // Low friction overshoots: the "boing", then the tick's own smaller one.
      Animated.spring(enter, {
        toValue: 1,
        friction: 5,
        tension: 140,
        useNativeDriver: true,
      }).start();
      Animated.sequence([
        Animated.delay(140),
        Animated.spring(tick, {
          toValue: 1,
          friction: 3.5,
          tension: 180,
          useNativeDriver: true,
        }),
      ]).start();
    }
    const leave = setTimeout(
      () =>
        Animated.timing(enter, {
          toValue: 0,
          duration: EXIT_MS,
          useNativeDriver: true,
        }).start(),
      TOAST_MS - EXIT_MS,
    );
    const hide = setTimeout(onHide, TOAST_MS);
    return () => {
      clearTimeout(leave);
      clearTimeout(hide);
    };
  }, [message, onHide, enter, tick, calm]);

  if (!message) return null;
  const motion = calm
    ? { opacity: enter }
    : {
        opacity: enter.interpolate({
          inputRange: [0, 0.4, 1],
          outputRange: [0, 1, 1],
          extrapolate: 'clamp',
        }),
        transform: [
          {
            translateY: enter.interpolate({
              inputRange: [0, 1],
              outputRange: [-48, 0],
            }),
          },
          {
            scale: enter.interpolate({
              inputRange: [0, 1],
              outputRange: [0.85, 1],
            }),
          },
        ],
      };
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      style={[_styles.toast, { top: insets.top + 8 }, motion]}
    >
      <Animated.View
        style={[
          _styles.toastTick,
          kind === 'error' && _styles.toastTickError,
          kind === 'neutral' && _styles.badgeNeutral,
          { transform: [{ scale: tick }] },
        ]}
      >
        <Ionicons
          name={
            kind === 'error'
              ? 'close'
              : kind === 'neutral'
              ? 'remove'
              : 'checkmark'
          }
          size={16}
          color={kind === 'neutral' ? colors.mute : colors.white}
        />
      </Animated.View>
      <View style={_styles.flxShrink}>
        <Text style={_styles.toastText}>{message}</Text>
      </View>
    </Animated.View>
  );
}
