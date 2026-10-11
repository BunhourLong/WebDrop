/**
 * Root navigation: bottom tabs. Same tree on Android and web — on web
 * react-navigation renders the tab bar with react-native-web.
 */
import { Text, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import _styles, { colors, hairline } from '@styles';
import HomeScreen from 'screens/HomeScreen';

const Tab = createBottomTabNavigator();

type TabState = { focused: boolean; children?: string };

function TabDot({ focused }: TabState) {
  return <View style={[_styles.tabDot, focused && _styles.tabDotActive]} />;
}

function TabLabel({ focused, children }: TabState) {
  return (
    <Text style={[_styles.tabLabel, focused && _styles.tabLabelActive]}>
      {children}
    </Text>
  );
}

export default function Navigation() {
  return (
    <NavigationContainer>
      <Tab.Navigator
        screenOptions={{
          headerShown: false,
          tabBarStyle: {
            backgroundColor: colors.paper,
            borderTopColor: colors.hairline,
            borderTopWidth: hairline,
          },
          tabBarIcon: TabDot,
          tabBarLabel: TabLabel,
        }}
      >
        <Tab.Screen name="Home" component={HomeScreen} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}
