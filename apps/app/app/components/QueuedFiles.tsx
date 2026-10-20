import { Text, View } from 'react-native';
import { formatBytes } from '@webdrop/client';
import _styles from '@styles';
import PressableScale from './PressableScale';

type Props = {
  /** Who the files go to, for the heading and the button. */
  label: string;
  files: { name: string; size: number }[];
  onRemove: (index: number) => void;
  onSend: () => void;
};

/**
 * Files picked for a device, not sent yet: a group under its row that says
 * who they go to, lets × take one back, and ends with the Send button.
 */
export default function QueuedFiles({ label, files, onRemove, onSend }: Props) {
  const total = files.reduce((sum, f) => sum + f.size, 0);
  const count = `${files.length} file${files.length === 1 ? '' : 's'}`;
  return (
    <View style={_styles.queue}>
      <View style={_styles.queueHead}>
        <Text style={_styles.textName}>Ready to send to {label}</Text>
        <Text style={_styles.textMeta}>
          {count} · {formatBytes(total)}
        </Text>
      </View>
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
            style={_styles.touchTarget}
            onPress={() => onRemove(i)}
            haptic="impactLight"
            accessibilityRole="button"
            accessibilityLabel={`Remove ${f.name}`}
          >
            <Text style={_styles.fileRemove}>×</Text>
          </PressableScale>
        </View>
      ))}
      <PressableScale
        style={[_styles.btn, _styles.queueSend]}
        onPress={onSend}
        haptic="impactMedium"
        accessibilityRole="button"
        accessibilityLabel={`Send ${count} to ${label}`}
      >
        <Text style={_styles.btnText}>Send {count}</Text>
      </PressableScale>
    </View>
  );
}
