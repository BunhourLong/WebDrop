/**
 * Root navigation: bottom tabs with the bubble tab bar.
 */
import { NavigationContainer } from '@react-navigation/native';
import {
  createBottomTabNavigator,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { Ionicons } from '@react-native-vector-icons/ionicons/static';
import BubbleTabBar from 'components/BubbleTabBar';
import HomeContainer from 'screens/Home/HomeContainer';

const Tab = createBottomTabNavigator();

const renderTabBar = (props: BottomTabBarProps) => <BubbleTabBar {...props} />;

function HomeIcon({ color, size }: { color: string; size: number }) {
  return <Ionicons name="home" color={color} size={size} />;
}

export default function Navigation() {
  return (
    <NavigationContainer>
      <Tab.Navigator
        tabBar={renderTabBar}
        screenOptions={{ headerShown: false }}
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
