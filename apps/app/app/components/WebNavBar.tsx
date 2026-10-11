/**
 * Web top navbar: brand on the left, text links centred. It takes the
 * same props as BubbleTabBar, so the tab navigator drives both; navigation
 * picks this one on web (with tabBarPosition: 'top').
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import _styles, { colors, fontSize, hairline, spacing } from '@styles';

export default function WebNavBar({
  state,
  descriptors,
  navigation,
}: BottomTabBarProps) {
  return (
    <View style={styles.bar}>
      <Text style={[_styles.textNameLg, styles.brand, styles.side]}>
        WebDrop
      </Text>
      <View style={styles.links}>
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const focused = state.index === index;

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
              onPress={onPress}
              style={[styles.link, focused && styles.linkActive]}
            >
              <Text
                style={[
                  _styles.tabLabel,
                  styles.linkText,
                  focused && _styles.tabLabelActive,
                ]}
              >
                {options.title ?? route.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {/* Same flex as the brand, so the links sit in the true centre. */}
      <View style={styles.side} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    backgroundColor: colors.paper,
    borderBottomWidth: hairline,
    borderBottomColor: colors.hairline,
  },
  brand: { fontSize: fontSize.name },
  side: { flex: 1 },
  links: { flexDirection: 'row', alignSelf: 'stretch', gap: spacing.xl },
  link: {
    justifyContent: 'center',
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  linkActive: { borderBottomColor: colors.accent },
  linkText: { fontSize: fontSize.body },
});
