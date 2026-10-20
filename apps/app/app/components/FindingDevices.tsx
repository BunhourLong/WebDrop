import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Text, View } from 'react-native';
import _styles from '@styles';

/** After this long, say why it's slow (a sleeping server wakes in ~a minute). */
export const SLOW_MS = 8000;

/**
 * Shown until the server sends the first device list: a dot sending out a
 * ping, like a radar looking around the room. Reduce Motion keeps it still.
 */
export default function FindingDevices() {
  const ping = useRef(new Animated.Value(0)).current;
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    let loop: Animated.CompositeAnimation | undefined;
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(calm => {
        if (calm || !live) return;
        loop = Animated.loop(
          Animated.timing(ping, {
            toValue: 1,
            duration: 1400,
            useNativeDriver: true,
          }),
        );
        loop.start();
      })
      .catch(() => {});
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      live = false;
      loop?.stop();
      clearTimeout(timer);
    };
  }, [ping]);

  return (
    <View
      style={_styles.finding}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={
        slow
          ? 'Looking for devices on this Wi-Fi. Still connecting.'
          : 'Looking for devices on this Wi-Fi'
      }
      accessibilityLiveRegion="polite"
    >
      <View style={_styles.findingRadar}>
        <Animated.View
          style={[
            _styles.findingRing,
            {
              opacity: ping.interpolate({
                inputRange: [0, 1],
                outputRange: [0.5, 0],
              }),
              transform: [
                {
                  scale: ping.interpolate({
                    inputRange: [0, 1],
                    outputRange: [1, 3],
                  }),
                },
              ],
            },
          ]}
        />
        <View style={_styles.findingDot} />
      </View>
      <View style={_styles.flxShrink}>
        <Text style={_styles.findingText}>
          Looking for devices on this Wi-Fi…
        </Text>
        {slow ? (
          <Text style={_styles.textMeta}>
            Still connecting. The first connection can take up to a minute.
          </Text>
        ) : null}
      </View>
    </View>
  );
}
