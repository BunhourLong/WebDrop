import { Text, View } from 'react-native';
import _styles from '@styles';

type Props = {
  title: string;
  /** Shown big on the right, the same on every screen; left out if undefined. */
  count?: number;
};

/** A list's heading with its count: "DEVICES ON THIS NETWORK   2". */
export default function SectionHeader({ title, count }: Props) {
  return (
    <View
      style={_styles.sectionLabel}
      accessible
      accessibilityRole="header"
      accessibilityLabel={count === undefined ? title : `${title}, ${count}`}
    >
      <Text style={_styles.textLabel}>{title}</Text>
      {count === undefined ? null : (
        <Text style={_styles.textFiles} maxFontSizeMultiplier={1.4}>
          {count}
        </Text>
      )}
    </View>
  );
}
