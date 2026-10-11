/**
 * Root navigation: one tab navigator for both platforms. Android gets the
 * bubble tab bar at the bottom; web gets a top navbar instead.
 */
import { Platform } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import {
  createBottomTabNavigator,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { Ionicons } from '@react-native-vector-icons/ionicons/static';
import BubbleTabBar from 'components/BubbleTabBar';
import WebNavBar from 'components/WebNavBar';
import HomeContainer from 'screens/Home/HomeContainer';

const Tab = createBottomTabNavigator();

const isWeb = Platform.OS === 'web';
const TabBar = isWeb ? WebNavBar : BubbleTabBar;
const renderTabBar = (props: BottomTabBarProps) => <TabBar {...props} />;

function HomeIcon({ color, size }: { color: string; size: number }) {
  return <Ionicons name="home" color={color} size={size} />;
}

export default function Navigation() {
  return (
    <NavigationContainer>
      <Tab.Navigator
        tabBar={renderTabBar}
        screenOptions={{
          headerShown: false,
          tabBarPosition: isWeb ? 'top' : 'bottom',
        }}
      >
        <Tab.Screen
          name="Home"
          component={HomeContainer}
          options={{ tabBarIcon: HomeIcon }}
        />
      </Tab.Navigator>
    </NavigationContainer>
  );
}
