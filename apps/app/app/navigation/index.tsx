/**
 * Root navigation: a stack whose first screen is the bottom tabs (bubble tab
 * bar); screens pushed on top, like a history device, cover the tab bar.
 */
import { NavigationContainer } from '@react-navigation/native';
import {
  createBottomTabNavigator,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Ionicons } from '@react-native-vector-icons/ionicons/static';
import BubbleTabBar from 'components/BubbleTabBar';
import HistoryContainer from 'screens/History/HistoryContainer';
import HistoryDetailContainer from 'screens/HistoryDetail/HistoryDetailContainer';
import HomeContainer from 'screens/Home/HomeContainer';
import SettingsContainer from 'screens/Settings/SettingsContainer';
import TransferDetailContainer from 'screens/TransferDetail/TransferDetailContainer';

export type RootStack = {
  Tabs: undefined;
  HistoryDetail: { deviceUuid: string };
  TransferDetail: { id: string };
};

const Stack = createNativeStackNavigator<RootStack>();
const Tab = createBottomTabNavigator();

const renderTabBar = (props: BottomTabBarProps) => <BubbleTabBar {...props} />;

function HomeIcon({ color, size }: { color: string; size: number }) {
  return <Ionicons name="home" color={color} size={size} />;
}

function HistoryIcon({ color, size }: { color: string; size: number }) {
  return <Ionicons name="time" color={color} size={size} />;
}

function SettingsIcon({ color, size }: { color: string; size: number }) {
  return <Ionicons name="settings" color={color} size={size} />;
}

function Tabs() {
  return (
    <Tab.Navigator tabBar={renderTabBar} screenOptions={{ headerShown: false }}>
      <Tab.Screen
        name="Home"
        component={HomeContainer}
        options={{ tabBarIcon: HomeIcon }}
      />
      <Tab.Screen
        name="History"
        component={HistoryContainer}
        options={{ tabBarIcon: HistoryIcon }}
      />
      <Tab.Screen
        name="Settings"
        component={SettingsContainer}
        options={{ tabBarIcon: SettingsIcon }}
      />
    </Tab.Navigator>
  );
}

export default function Navigation() {
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Tabs" component={Tabs} />
        <Stack.Screen name="HistoryDetail" component={HistoryDetailContainer} />
        <Stack.Screen
          name="TransferDetail"
          component={TransferDetailContainer}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
