import { Text, View } from 'react-native';
import { formatBytes, isEnded, type TransferView } from '@webdrop/client';
import _styles from '@styles';
import PressableScale from 'components/PressableScale';

type Props = {
  transfers: TransferView[];
  labelOf: (peer: string) => string;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
  onCancel: (id: string) => void;
  onDismiss: (id: string) => void;
};

const OUTCOME: Record<string, string> = {
  done: 'Done',
  cancelled: 'Cancelled',
  declined: 'Declined',
  expired: 'Not answered in time',
};

/** Incoming offers to answer, and every transfer's progress or outcome. */
export default function TransferList({
  transfers,
  labelOf,
  onAccept,
  onDecline,
  onCancel,
  onDismiss,
}: Props) {
  if (!transfers.length) return null;
  const link = (text: string, onPress: () => void) => (
    <PressableScale
      onPress={onPress}
      haptic="impactLight"
      accessibilityRole="button"
    >
      <Text style={_styles.textLink}>{text}</Text>
    </PressableScale>
  );
  return (
    <View>
      <View style={_styles.sectionLabel}>
        <Text style={_styles.textLabel}>Transfers</Text>
        <Text style={_styles.textLabel}>{transfers.length}</Text>
      </View>
      {transfers.map((t, i) => {
        const who = labelOf(t.peer);
        const what =
          t.files.length === 1 ? t.files[0].name : `${t.files.length} files`;
        const running = t.status === 'sending' || t.status === 'receiving';
        return (
          <View
            key={t.id}
            style={[
              _styles.listRow,
              i === transfers.length - 1 && _styles.listRowLast,
            ]}
          >
            <View style={_styles.listRowBody}>
              <Text style={_styles.textName}>
                {t.direction === 'out' ? `To ${who}` : `From ${who}`}
              </Text>
              <Text style={_styles.textMeta} numberOfLines={2}>
                {what} · {formatBytes(t.totalBytes)} ·{' '}
                {t.status === 'offered'
                  ? `${who} wants to send this`
                  : t.status === 'waiting'
                  ? `waiting for ${who} to accept`
                  : running
                  ? `${Math.floor(t.percent)}% · ${formatBytes(t.speed)}/s`
                  : OUTCOME[t.status] ?? `Failed (${t.status})`}
              </Text>
              {running ? (
                <View style={_styles.progressTrack}>
                  <View
                    style={[_styles.progressFill, { width: `${t.percent}%` }]}
                  />
                </View>
              ) : null}
            </View>
            <View style={[_styles.listRowTrailing, _styles.rowActions]}>
              {t.status === 'offered' ? (
                <>
                  {link('accept', () => onAccept(t.id))}
                  {link('decline', () => onDecline(t.id))}
                </>
              ) : isEnded(t) ? (
                link('clear', () => onDismiss(t.id))
              ) : (
                link('cancel', () => onCancel(t.id))
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}
