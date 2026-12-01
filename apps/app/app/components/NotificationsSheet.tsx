import { Modal, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@react-native-vector-icons/ionicons/static';
import { formatBytes, type TransferView } from '@webdrop/client';
import _styles, { colors } from '@styles';
import { transferOutcome } from 'lib/transferToast';
import ActionButton from './ActionButton';
import PressableScale from './PressableScale';

type Props = {
  /** Finished transfers (isEnded), newest first. */
  transfers: TransferView[];
  labelOf: (peer: string) => string;
  onDismiss: (id: string) => void;
  onClose: () => void;
};

/** The round badge before each row: the same look as the toast's tick. */
const BADGE = {
  success: { icon: 'checkmark', style: _styles.toastTick },
  error: { icon: 'close', style: [_styles.toastTick, _styles.toastTickError] },
  neutral: { icon: 'remove', style: [_styles.toastTick, _styles.badgeNeutral] },
} as const;

const OUTCOME_TEXT = {
  success: _styles.textOk,
  error: _styles.textAccent,
  neutral: undefined,
};

/** Finished transfers, out of Home's way: read them, clear one or all. */
export default function NotificationsSheet({
  transfers,
  labelOf,
  onDismiss,
  onClose,
}: Props) {
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <View style={_styles.modal}>
        <Pressable
          style={_styles.modalScrim}
          accessibilityLabel="Close notifications"
          onPress={onClose}
        />
        <View style={[_styles.containerModal, _styles.containerModalFlush]}>
          <Text style={_styles.modalTitle} accessibilityRole="header">
            Notifications
          </Text>
          {transfers.length ? (
            transfers.map(t => {
              const who = t.peerLabel ?? labelOf(t.peer);
              const title = t.direction === 'out' ? `To ${who}` : `From ${who}`;
              const what =
                t.files.length === 1
                  ? t.files[0].name
                  : `${t.files.length} files`;
              const outcome = transferOutcome(t);
              const badge = BADGE[outcome.kind];
              return (
                <View key={t.id} style={_styles.listRow}>
                  <View style={badge.style}>
                    <Ionicons
                      name={badge.icon}
                      size={16}
                      color={
                        outcome.kind === 'neutral' ? colors.mute : colors.white
                      }
                    />
                  </View>
                  {/* Read as one sentence, then the Clear button. */}
                  <View
                    style={_styles.listRowBody}
                    accessible
                    accessibilityLabel={`${title}: ${what}, ${formatBytes(
                      t.totalBytes,
                    )}. ${outcome.text}`}
                  >
                    <Text style={_styles.textName}>{title}</Text>
                    <Text style={_styles.textMeta}>
                      {what} · {formatBytes(t.totalBytes)}
                    </Text>
                    <Text
                      style={[_styles.textMeta, OUTCOME_TEXT[outcome.kind]]}
                    >
                      {outcome.text}
                    </Text>
                  </View>
                  <ActionButton
                    label="Clear"
                    onPress={() => onDismiss(t.id)}
                    accessibilityLabel={`Clear ${title.toLowerCase()}, ${what}`}
                  />
                </View>
              );
            })
          ) : (
            <Text style={_styles.textHint}>
              Finished transfers show up here.
            </Text>
          )}
          <View style={_styles.modalActionsFlush}>
            {transfers.length > 1 ? (
              <PressableScale
                style={[_styles.btn, _styles.btnGhost]}
                onPress={() => transfers.forEach(t => onDismiss(t.id))}
                haptic="impactLight"
                accessibilityRole="button"
                accessibilityLabel={`Clear all ${transfers.length} notifications`}
              >
                <Text style={_styles.btnGhostText}>Clear all</Text>
              </PressableScale>
            ) : null}
            <PressableScale
              style={_styles.btn}
              onPress={onClose}
              haptic="impactLight"
              accessibilityRole="button"
            >
              <Text style={_styles.btnText}>Done</Text>
            </PressableScale>
          </View>
        </View>
      </View>
    </Modal>
  );
}
