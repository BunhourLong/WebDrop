import { Text, View } from 'react-native';
import _styles from '@styles';

export default function HomeScreen() {
  return (
    <View style={_styles.screen}>
      <View style={_styles.header}>
        <Text style={_styles.h1}>Home</Text>
      </View>
    </View>
  );
}
