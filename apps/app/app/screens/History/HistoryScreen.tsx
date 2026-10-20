import { FlatList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { TransferEntry } from '@webdrop/client';
import SectionHeader from 'components/SectionHeader';
import _styles from '@styles';
import HistoryRow from 'components/HistoryRow';

type Props = {
  history: TransferEntry[];
  onOpen: (id: string) => void;
};

/** Every transfer, newest first; a row opens its files. */
export default function HistoryScreen({ history, onOpen }: Props) {
  return (
    <SafeAreaView style={_styles.screen} edges={['top']}>
      <View style={_styles.header}>
        <Text style={_styles.h1}>History</Text>
      </View>
      <SectionHeader title="Transfers" count={history.length} />
      <FlatList
        data={history}
        renderItem={({ item, index }) => (
          <HistoryRow
            entry={item}
            last={index === history.length - 1}
            onPress={() => onOpen(item.id)}
          />
        )}
        ListEmptyComponent={
          <Text style={_styles.textHint}>No transfers yet.</Text>
        }
      />
    </SafeAreaView>
  );
}
