import { FlatList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatBytes, type TransferEntry } from '@webdrop/client';
import _styles from '@styles';
import PressableScale from 'components/PressableScale';

type Props = {
  transfer: TransferEntry;
  onBack: () => void;
};

/** The files of one completed transfer: name, type and size. */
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
        <Text style={_styles.h1}>
          {transfer.direction === 'sent'
            ? `Sent to ${transfer.label}`
            : `Received from ${transfer.label}`}
        </Text>
        <Text style={_styles.textMeta}>
          {new Date(transfer.at).toLocaleString()}
        </Text>
      </View>
      <View style={_styles.sectionLabel}>
        <Text style={_styles.textLabel}>Files</Text>
        <Text style={_styles.textLabel}>{files.length}</Text>
      </View>
      <FlatList
        data={files}
        keyExtractor={(_, i) => String(i)}
        renderItem={({ item, index }) => (
          <View
            style={[
              _styles.listRow,
              index === files.length - 1 && _styles.listRowLast,
            ]}
          >
            <View style={_styles.listRowBody}>
              <Text style={_styles.textName}>{item.name}</Text>
              <Text style={_styles.textMeta}>
                {`${item.mimeType || 'Unknown type'} · ${formatBytes(
                  item.sizeBytes,
                )}`}
              </Text>
            </View>
          </View>
        )}
      />
    </SafeAreaView>
  );
}
