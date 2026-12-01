import { Modal, Pressable, Text, View } from 'react-native';
import {
  formatBytes,
  isEnded,
  useSecondsLeft,
  type TransferView,
} from '@webdrop/client';
import SectionHeader from './SectionHeader';
import _styles from '@styles';
import ActionButton from './ActionButton';
import PressableScale from './PressableScale';

type Props = {
  transfers: TransferView[];
  labelOf: (peer: string) => string;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
  onCancel: (id: string) => void;
  /** An interrupted send: try now (it also resumes on its own). */
  onResume: (id: string) => void;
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

const link = (text: string, onPress: () => void, label?: string) => (
  <ActionButton label={text} onPress={onPress} accessibilityLabel={label} />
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
          <Text style={_styles.textName}>
            From {transfer.peerLabel ?? labelOf(transfer.peer)}
          </Text>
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

/** Incoming offers to answer as a sheet; transfers waiting or in progress
 * stay in the list, so the Nearby list is never lost. */
export default function TransferList({
  transfers,
  labelOf,
  onAccept,
  onDecline,
  onCancel,
  onResume,
}: Props) {
  const offers = transfers.filter(t => t.status === 'offered');
  // Finished ones live in the notifications sheet (the bell), not on Home.
  const rest = transfers.filter(t => t.status !== 'offered' && !isEnded(t));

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
          <SectionHeader title="Transfers" count={rest.length} />
          {rest.map((t, i) => {
            const who = t.peerLabel ?? labelOf(t.peer);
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
            // The channel dropped: it keeps its place and progress until it
            // resumes on its own or is cancelled. Only the sender, who has
            // the file, can resume.
            if (t.status === 'interrupted') {
              const out = t.direction === 'out';
              return (
                <View key={t.id} style={rowStyle}>
                  <View style={_styles.listRowBody}>
                    <Text style={_styles.textName}>
                      {Math.floor(t.percent)}% · {title}
                    </Text>
                    <Text
                      style={[_styles.textMeta, _styles.textAccent]}
                      accessibilityLiveRegion="polite"
                    >
                      {out
                        ? `Interrupted · resumes when ${who} is back`
                        : `Interrupted · waiting for ${who}`}
                    </Text>
                    <Text style={_styles.textMeta} numberOfLines={1}>
                      {formatBytes(doneBytes(t))} of {size} · {currentFile(t)}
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
                  {out ? (
                    <ActionButton
                      label="Resume"
                      variant="primary"
                      onPress={() => onResume(t.id)}
                      accessibilityLabel={`Resume transfer ${title.toLowerCase()}`}
                    />
                  ) : null}
                  {link(
                    'Cancel',
                    () => onCancel(t.id),
                    `Cancel transfer ${title.toLowerCase()}`,
                  )}
                </View>
              );
            }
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
                  {link(
                    'Cancel',
                    () => onCancel(t.id),
                    `Cancel transfer ${title.toLowerCase()}`,
                  )}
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
                {link(
                  'Cancel',
                  () => onCancel(t.id),
                  `Cancel transfer ${title.toLowerCase()}`,
                )}
              </View>
            );
          })}
        </>
      ) : null}
    </>
  );
}
