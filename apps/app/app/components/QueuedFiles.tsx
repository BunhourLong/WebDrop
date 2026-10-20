import { Text, View } from 'react-native';
import { formatBytes } from '@webdrop/client';
import _styles from '@styles';
import PressableScale from './PressableScale';

type Props = {
  files: { name: string; size: number }[];
  onRemove: (index: number) => void;
};

/** Files picked for a device, not sent yet; × takes one back. */
export default function QueuedFiles({ files, onRemove }: Props) {
  return (
    <View>
      {files.map((f, i) => (
        // Index key: the same file may be queued twice.
        <View key={i} style={_styles.fileRow}>
          <View style={_styles.listRowBody}>
            <Text style={_styles.textName} numberOfLines={1}>
              {f.name}
            </Text>
            <Text style={_styles.textMeta}>{formatBytes(f.size)}</Text>
          </View>
          <PressableScale
            onPress={() => onRemove(i)}
            haptic="impactLight"
            accessibilityRole="button"
            accessibilityLabel={`Remove ${f.name}`}
          >
            <Text style={_styles.fileRemove}>×</Text>
          </PressableScale>
        </View>
      ))}
    </View>
  );
}
