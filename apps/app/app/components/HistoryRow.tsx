import { Text, View } from 'react-native';
import { historyText, historyWho, type HistoryEntry } from '@webdrop/client';
import _styles from '@styles';
import PressableScale from './PressableScale';

type Props = {
  entry: HistoryEntry;
  last: boolean;
  /** Without it the row isn't pressable (the detail screen). */
  onPress?: () => void;
};

/** One pairing or transfer: who with, how it ended, and when. */
export default function HistoryRow({ entry, last, onPress }: Props) {
  return (
    <PressableScale
      style={[_styles.listRow, last && _styles.listRowLast]}
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
    >
      <View style={_styles.listRowBody}>
        <Text style={_styles.textName}>{historyWho(entry)}</Text>
        <Text style={_styles.textMeta}>{historyText(entry)}</Text>
      </View>
      <Text style={_styles.historyTime}>
        {new Date(entry.at).toLocaleString()}
      </Text>
    </PressableScale>
  );
}
