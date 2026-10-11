import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import _styles from '@styles';

export default function HomeScreen() {
  return (
    // Top only: the tab bar already pads the bottom inset.
    <SafeAreaView style={_styles.screen} edges={['top']}>
      <View style={_styles.header}>
        <Text style={_styles.h1}>Home</Text>
      </View>
    </SafeAreaView>
  );
}
