import { FlatList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { TransferEntry } from '@webdrop/client';
import _styles from '@styles';
import HistoryRow from 'components/HistoryRow';
import PressableScale from 'components/PressableScale';

type Props = {
  /** One device's entries, newest first. */
  entries: TransferEntry[];
  onBack: () => void;
  onOpen: (id: string) => void;
};

/** The transfers with one device; a row opens its files. */
export default function HistoryDetailScreen({
  entries,
  onBack,
  onOpen,
}: Props) {
  return (
    <SafeAreaView style={_styles.screen}>
      <View style={_styles.header}>
        <PressableScale
          onPress={onBack}
          haptic="impactLight"
          accessibilityRole="button"
        >
          <Text style={_styles.headerBack}>Back</Text>
        </PressableScale>
        <Text style={_styles.h1}>{entries[0]?.label ?? 'Unknown device'}</Text>
        {entries[0] ? (
          <Text style={_styles.textMeta}>{entries[0].platform}</Text>
        ) : null}
      </View>
      <View style={_styles.sectionLabel}>
        <Text style={_styles.textLabel}>Transfers</Text>
        <Text style={_styles.textLabel}>{entries.length}</Text>
      </View>
      <FlatList
        data={entries}
        renderItem={({ item, index }) => (
          <HistoryRow
            entry={item}
            last={index === entries.length - 1}
            onPress={() => onOpen(item.id)}
          />
        )}
      />
    </SafeAreaView>
  );
}
