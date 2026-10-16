import { FlatList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatBytes, type TransferEntry } from '@webdrop/client';
import _styles from '@styles';
import PressableScale from 'components/PressableScale';

type Props = {
  /** Completed transfers with any device, newest first. */
  transfers: TransferEntry[];
  onOpen: (transfer: TransferEntry) => void;
};

/** Files sent and received; a tap shows the files. */
export default function HistoryScreen({ transfers, onOpen }: Props) {
  return (
    <SafeAreaView style={_styles.screen} edges={['top']}>
      <View style={_styles.header}>
        <Text style={_styles.h1}>History</Text>
      </View>
      <View style={_styles.sectionLabel}>
        <Text style={_styles.textLabel}>Transfers</Text>
        <Text style={_styles.textLabel}>{transfers.length}</Text>
      </View>
      <FlatList
        data={transfers}
        keyExtractor={t => t.id}
        renderItem={({ item, index }) => {
          const size = formatBytes(item.totalBytes);
          const way = item.direction === 'sent' ? 'Sent to' : 'Received from';
          return (
            <PressableScale
              style={[
                _styles.listRow,
                index === transfers.length - 1 && _styles.listRowLast,
              ]}
              onPress={() => onOpen(item)}
              accessibilityRole="button"
            >
              <View style={_styles.listRowBody}>
                <Text style={_styles.textName} numberOfLines={1}>
                  {item.files.length === 1
                    ? item.files[0].name
                    : `${item.files.length} files`}
                </Text>
                <Text style={_styles.textMeta}>
                  {`${way} ${item.label} · ${size}`}
                </Text>
              </View>
              <Text style={_styles.historyTime}>
                {new Date(item.at).toLocaleString()}
              </Text>
            </PressableScale>
          );
        }}
        ListEmptyComponent={
          <Text style={_styles.textHint}>No files sent or received yet.</Text>
        }
      />
    </SafeAreaView>
  );
}
