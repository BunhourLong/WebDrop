import { FlatList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { HistoryEntry } from '@webdrop/client';
import _styles from '@styles';
import HistoryRow from 'components/HistoryRow';

type Props = {
  history: HistoryEntry[];
  onOpen: (deviceUuid: string) => void;
};

/** Every pairing attempt, newest first. */
export default function HistoryScreen({ history, onOpen }: Props) {
  return (
    <SafeAreaView style={_styles.screen} edges={['top']}>
      <View style={_styles.header}>
        <Text style={_styles.h1}>History</Text>
      </View>
      <View style={_styles.sectionLabel}>
        <Text style={_styles.textLabel}>Pairings and transfers</Text>
        <Text style={_styles.textLabel}>{history.length}</Text>
      </View>
      <FlatList
        data={history}
        renderItem={({ item, index }) => (
          <HistoryRow
            entry={item}
            last={index === history.length - 1}
            onPress={() => onOpen(item.deviceUuid)}
          />
        )}
        ListEmptyComponent={
          <Text style={_styles.textHint}>No pairings or transfers yet.</Text>
        }
      />
    </SafeAreaView>
  );
}
