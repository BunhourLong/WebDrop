import { Modal, Pressable, Text, View } from 'react-native';
import {
  formatBytes,
  isEnded,
  useSecondsLeft,
  type TransferView,
} from '@webdrop/client';
import _styles from '@styles';
import PressableScale from './PressableScale';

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
  // REQ-21: a hash mismatch discards the whole transfer.
  HASH_MISMATCH: '✗ damaged, discarded',
};

const running = (t: TransferView) =>
  t.status === 'sending' || t.status === 'receiving';

/** Bytes that have crossed the wire so far. */
const doneBytes = (t: TransferView) =>
  Math.round((t.percent / 100) * t.totalBytes);

/** "–2 min left" from the smoothed speed; hidden until there is a speed. */
const timeLeft = (t: TransferView): string | undefined => {
  const seconds = (t.totalBytes - doneBytes(t)) / t.speed;
  if (!isFinite(seconds) || seconds < 1) return undefined;
  return seconds < 60
    ? `–${Math.round(seconds)}s left`
    : `–${Math.round(seconds / 60)} min left`;
};

/** Files go in order, so the current one is where the cumulative sizes pass
 * the bytes received so far. */
const currentFile = (t: TransferView): string | undefined => {
  const done = doneBytes(t);
  let seen = 0;
  for (const f of t.files) {
    seen += f.size;
    if (done < seen) return f.name;
  }
  return t.files[t.files.length - 1]?.name;
};

const link = (text: string, onPress: () => void, accent = false) => (
  <PressableScale
    style={_styles.listRowTrailing}
    onPress={onPress}
    haptic="impactLight"
    accessibilityRole="button"
  >
    <Text style={[_styles.textLink, !accent && _styles.textMute]}>{text}</Text>
  </PressableScale>
);

/** The incoming offer as a bottom sheet: device, each file with its size, the
 * expiry countdown, one tap to answer. */
function OfferSheet({
  offers,
  labelOf,
  onAccept,
  onDecline,
}: Pick<Props, 'labelOf' | 'onAccept' | 'onDecline'> & {
  offers: TransferView[];
}) {
  return (
    <Modal
      transparent
      animationType="slide"
      // Back is the safe exit: decline, never accept.
      onRequestClose={() => offers.forEach(t => onDecline(t.id))}
    >
      <View style={_styles.modal}>
        {/* Tapping outside is back's twin: the safe exit, decline. */}
        <Pressable
          style={_styles.modalScrim}
          accessibilityLabel="Decline"
          onPress={() => offers.forEach(t => onDecline(t.id))}
        />
        <View style={[_styles.containerModal, _styles.containerModalFlush]}>
          <Text style={_styles.modalTitle}>Incoming</Text>
          {offers.map(t => (
            <OfferCard
              key={t.id}
              transfer={t}
              labelOf={labelOf}
              onAccept={onAccept}
              onDecline={onDecline}
            />
          ))}
        </View>
      </View>
    </Modal>
  );
}

function OfferCard({
  transfer,
  labelOf,
  onAccept,
  onDecline,
}: Pick<Props, 'labelOf' | 'onAccept' | 'onDecline'> & {
  transfer: TransferView;
}) {
  const secondsLeft = useSecondsLeft(transfer.expiresAt ?? 0);
  return (
    <View style={_styles.modalActions}>
      <View style={_styles.listRow}>
        <View style={_styles.listRowBody}>
          <Text style={_styles.textName}>From {labelOf(transfer.peer)}</Text>
          <Text style={_styles.textMeta}>
            {transfer.files.length === 1
              ? transfer.files[0].name
              : `${transfer.files.length} files`}{' '}
            · {formatBytes(transfer.totalBytes)}
          </Text>
          {/* One file already names itself in the meta line. */}
          {transfer.files.length > 1
            ? transfer.files.map(f => (
                <Text key={f.name} style={_styles.textMeta}>
                  {f.name} · {formatBytes(f.size)}
                </Text>
              ))
            : null}
          <Text style={_styles.textMeta}>expires in {secondsLeft}s</Text>
        </View>
      </View>
      <View style={_styles.modalActionsFlush}>
        <PressableScale
          style={_styles.btn}
          onPress={() => onAccept(transfer.id)}
          haptic="impactMedium"
          accessibilityRole="button"
        >
          <Text style={_styles.btnText}>Accept</Text>
        </PressableScale>
        <PressableScale
          style={[_styles.btn, _styles.btnGhost]}
          onPress={() => onDecline(transfer.id)}
          haptic="impactLight"
          accessibilityRole="button"
        >
          <Text style={_styles.btnGhostText}>Decline</Text>
        </PressableScale>
      </View>
    </View>
  );
}

/** Incoming offers to answer as a sheet; every other transfer's progress or
 * outcome stays in the list, so the Nearby list is never lost. */
export default function TransferList({
  transfers,
  labelOf,
  onAccept,
  onDecline,
  onCancel,
  onDismiss,
}: Props) {
  const offers = transfers.filter(t => t.status === 'offered');
  const rest = transfers.filter(t => t.status !== 'offered');

  return (
    <>
      {offers.length ? (
        <OfferSheet
          offers={offers}
          labelOf={labelOf}
          onAccept={onAccept}
          onDecline={onDecline}
        />
      ) : null}
      {rest.length ? (
        <>
          <View style={_styles.sectionLabel}>
            <Text style={_styles.textLabel}>Transfers</Text>
            <Text style={_styles.textLabel}>{rest.length}</Text>
          </View>
          {rest.map((t, i) => {
            const who = labelOf(t.peer);
            const title = t.direction === 'out' ? `To ${who}` : `From ${who}`;
            const what =
              t.files.length === 1
                ? t.files[0].name
                : `${t.files.length} files`;
            const size = formatBytes(t.totalBytes);
            const rowStyle = [
              _styles.listRow,
              i === rest.length - 1 && _styles.listRowLast,
            ];
            if (running(t)) {
              return (
                <View key={t.id} style={rowStyle}>
                  <View style={_styles.listRowBody}>
                    <Text style={_styles.textName}>
                      {Math.floor(t.percent)}% · {title}
                    </Text>
                    <Text style={_styles.textMeta}>
                      {formatBytes(doneBytes(t))} of {size} ·{' '}
                      {formatBytes(t.speed)}/s
                      {timeLeft(t) ? ` · ${timeLeft(t)}` : ''}
                    </Text>
                    <Text style={_styles.textMeta} numberOfLines={1}>
                      {currentFile(t)}
                    </Text>
                    <View style={_styles.progressTrack}>
                      <View
                        style={[
                          _styles.progressFill,
                          { width: `${t.percent}%` },
                        ]}
                      />
                    </View>
                  </View>
                  {link('cancel', () => onCancel(t.id))}
                </View>
              );
            }
            if (isEnded(t)) {
              return (
                <View key={t.id} style={rowStyle}>
                  <View style={_styles.listRowBody}>
                    <Text style={_styles.textName}>{title}</Text>
                    <Text style={_styles.textMeta}>
                      {what} · {size} ·{' '}
                      {t.status === 'done'
                        ? `✓ ${
                            t.direction === 'in' ? 'received' : 'sent'
                          } and verified`
                        : OUTCOME[t.status] ?? `Failed (${t.status})`}
                    </Text>
                    {t.files.length > 1
                      ? t.files.map(f => (
                          <Text key={f.name} style={_styles.textMeta}>
                            {t.status === 'done' ? '✓' : '✗'} {f.name}
                          </Text>
                        ))
                      : null}
                  </View>
                  {link('clear', () => onDismiss(t.id))}
                </View>
              );
            }
            // Waiting on the other side to answer; cancellable.
            return (
              <View key={t.id} style={rowStyle}>
                <View style={_styles.listRowBody}>
                  <Text style={_styles.textName}>{title}</Text>
                  <Text style={_styles.textMeta}>
                    {what} · {size} · waiting for {who} to accept
                  </Text>
                </View>
                {link('cancel', () => onCancel(t.id))}
              </View>
            );
          })}
        </>
      ) : null}
    </>
  );
}
