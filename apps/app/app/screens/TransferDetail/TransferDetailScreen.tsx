import { FlatList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  formatBytes,
  historyText,
  historyWho,
  transferTotal,
  type TransferEntry,
} from '@webdrop/client';
import _styles from '@styles';
import PressableScale from 'components/PressableScale';

type Props = {
  transfer: TransferEntry;
  onBack: () => void;
};

/** Like web's: who with, how it ended, each file's size, then the total. */
export default function TransferDetailScreen({ transfer, onBack }: Props) {
  const { files } = transfer;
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
        <Text style={_styles.h1}>{historyWho(transfer)}</Text>
        <Text style={_styles.textMeta}>
          {`${historyText(transfer)} · ${new Date(
            transfer.at,
          ).toLocaleString()}`}
        </Text>
      </View>
      <View style={_styles.sectionLabel}>
        <Text style={_styles.textLabel}>Files</Text>
        <Text style={_styles.textLabel}>{files.length}</Text>
      </View>
      <FlatList
        data={files}
        keyExtractor={(_, i) => String(i)}
        renderItem={({ item }) => (
          <View style={_styles.listRow}>
            <View style={_styles.listRowBody}>
              <Text style={_styles.textName}>{item.name}</Text>
            </View>
            <Text style={_styles.historyTime}>
              {formatBytes(item.sizeBytes)}
            </Text>
          </View>
        )}
        ListFooterComponent={
          <View style={[_styles.listRow, _styles.listRowLast]}>
            <View style={_styles.listRowBody}>
              <Text style={_styles.textName}>{transferTotal(transfer)}</Text>
            </View>
            <Text style={[_styles.textName, _styles.listRowTrailing]}>
              {formatBytes(transfer.totalBytes)}
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}
