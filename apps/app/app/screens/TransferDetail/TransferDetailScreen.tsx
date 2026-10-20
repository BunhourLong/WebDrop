import { ScrollView, Text, View } from 'react-native';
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
  /** Undefined when the id isn't in this device's history. */
  transfer?: TransferEntry;
  onBack: () => void;
};

/** One transfer: who with, how it ended, each file's size, and the total. */
export default function TransferDetailScreen({ transfer, onBack }: Props) {
  const back = (
    <PressableScale
      onPress={onBack}
      haptic="impactLight"
      accessibilityRole="button"
    >
      <Text style={_styles.headerBack}>Back</Text>
    </PressableScale>
  );
  if (!transfer) {
    return (
      <SafeAreaView style={_styles.screen}>
        <View style={_styles.header}>
          {back}
          <Text style={_styles.h1}>Transfer not found</Text>
        </View>
        <Text style={_styles.textHint}>
          It may have been cleared from this device.
        </Text>
      </SafeAreaView>
    );
  }
  const total = transferTotal(transfer);
  return (
    <SafeAreaView style={_styles.screen}>
      <ScrollView>
        <View style={_styles.header}>
          {back}
          <Text style={_styles.h1}>{historyWho(transfer)}</Text>
          <Text style={_styles.textMeta}>
            {historyText(transfer)} · {new Date(transfer.at).toLocaleString()}
          </Text>
        </View>
        <View style={_styles.sectionLabel}>
          <Text style={_styles.textLabel}>Files</Text>
          <Text style={_styles.textLabel}>{transfer.files.length}</Text>
        </View>
        {transfer.files.map((file, i) => (
          <View key={i} style={_styles.listRow}>
            <View style={_styles.listRowBody}>
              <Text style={_styles.textName}>{file.name}</Text>
            </View>
            <Text style={_styles.historyTime}>
              {formatBytes(file.sizeBytes)}
            </Text>
          </View>
        ))}
        <View style={[_styles.listRow, _styles.listRowLast]}>
          <View style={_styles.listRowBody}>
            <Text style={_styles.textName}>{total}</Text>
          </View>
          <Text style={_styles.historyTime}>
            {formatBytes(transfer.totalBytes)}
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
