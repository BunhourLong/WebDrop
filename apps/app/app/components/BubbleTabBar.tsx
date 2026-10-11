/**
 * Floating pill tab bar with a bubble that springs to the focused tab.
 * Ported from Khmer-eID's legacy bubble-app-tab, minus reanimated/expo-blur:
 * RN's Animated covers one translateX, and runs the same on Android and web.
 *
 * Icons and labels come from each screen's `tabBarIcon` / `title` options.
 */
import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import _styles, { colors, hairline, radius, shadows, spacing } from '@styles';

const BAR_HEIGHT = 58;
const BAR_PADDING = 3;
const ICON_SIZE = 22;

export default function BubbleTabBar({
  state,
  descriptors,
  navigation,
}: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  // Tabs are flex: 1, so every tab has the same size; one measurement does.
  const [tab, setTab] = useState({ width: 0, height: 0 });
  const x = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(x, {
      toValue: state.index * tab.width,
      damping: 20,
      stiffness: 300,
      mass: 0.8,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [state.index, tab.width, x]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setTab(prev =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );
  };

  return (
    <View
      style={[styles.wrapper, { paddingBottom: insets.bottom + spacing.sm }]}
    >
      <View style={styles.bar}>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.bubble,
            { width: tab.width, height: tab.height },
            { transform: [{ translateX: x }] },
          ]}
        />
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const focused = state.index === index;
          const color = focused ? colors.ink : colors.mute;

          const onPress = () => {
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!focused && !event.defaultPrevented) {
              navigation.navigate(route.name, route.params);
            }
          };

          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={options.tabBarAccessibilityLabel}
              onPress={onPress}
              onLayout={index === 0 ? onLayout : undefined}
              style={({ pressed }) => [styles.tab, pressed && _styles.pressed]}
            >
              {options.tabBarIcon?.({ focused, color, size: ICON_SIZE })}
              <Text
                numberOfLines={1}
                style={[_styles.tabLabel, focused && _styles.tabLabelActive]}
              >
                {options.title ?? route.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    backgroundColor: colors.paper,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
  },
  bar: {
    flexDirection: 'row',
    height: BAR_HEIGHT,
    padding: BAR_PADDING,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: colors.hairline,
    backgroundColor: colors.paper,
    ...shadows.md,
  },
  bubble: {
    position: 'absolute',
    top: BAR_PADDING,
    left: BAR_PADDING,
    borderRadius: radius.pill,
    backgroundColor: colors.paper2,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    // Android draws its keyboard-focus highlight over the view's bounds; the
    // clip keeps it the bubble's pill shape instead of a square box.
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
});
