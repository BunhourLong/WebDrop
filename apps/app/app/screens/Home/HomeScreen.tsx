import { useCallback, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@react-native-vector-icons/ionicons/static';
import {
  isEnded,
  type Pairing,
  type TransferView,
  type TrustedPeers,
} from '@webdrop/client';
import type { Peer, PeerId, Pin } from '@shared/events';
import SectionHeader from 'components/SectionHeader';
import _styles, { colors } from '@styles';
import NotificationsSheet from 'components/NotificationsSheet';
import ActionButton from 'components/ActionButton';
import FindingDevices from 'components/FindingDevices';
import PairingSheet from 'components/PairingSheet';
import PressableScale from 'components/PressableScale';
import QueuedFiles from 'components/QueuedFiles';
import { PLATFORM_ICONS, deviceMeta } from 'lib/deviceMeta';
import TransferList from 'components/TransferList';
import { pickFiles, type PickedFile } from 'services/files/pick';

/** File transfer: trusted peers get "send"; offers and progress list. */
export type TransferControls = {
  list: TransferView[];
  onSend: (peer: PeerId, files: PickedFile[]) => void;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
  onCancel: (id: string) => void;
  onResume: (id: string) => void;
  onDismiss: (id: string) => void;
};

type Props = {
  peers: Peer[];
  selfId?: string;
  error?: string;
  pairing?: Pairing;
  trusted: TrustedPeers;
  onRename: (label: string) => void;
  onPair: (peer: PeerId) => void;
  onRedeemPin: (from: PeerId, pin: Pin) => void;
  onClosePairing: (peer: PeerId) => void;
  /** Re-asks the room for its peers; enables pull-to-refresh. */
  refresh?: () => void | Promise<void>;
  transfer?: TransferControls;
};

export default function HomeScreen({
  peers,
  selfId,
  error,
  pairing,
  trusted,
  onRename,
  onPair,
  onRedeemPin,
  onClosePairing,
  refresh,
  transfer,
}: Props) {
  // The label being typed for your own row; undefined when not editing.
  const [draft, setDraft] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const pulling = useRef(false);

  // One pull at a time; the spinner stays up until `refresh` settles.
  const onRefresh = useCallback(async () => {
    if (!refresh || pulling.current) return;
    pulling.current = true;
    setRefreshing(true);
    try {
      await refresh();
    } catch {
      // The screen shows its own error; the spinner just stops.
    } finally {
      pulling.current = false;
      setRefreshing(false);
    }
  }, [refresh]);

  // Files picked per peer, held until the user presses send.
  const [queued, setQueued] = useState<Record<PeerId, PickedFile[]>>({});
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  // selfId comes with the first `room:peers`: before it, still connecting.
  const loading = !selfId && !error;
  const finished = transfer ? transfer.list.filter(isEnded) : [];
  const labelOf = (id: PeerId) =>
    peers.find(p => p.id === id)?.label ?? 'Other device';
  const choose = async (peer: PeerId) => {
    const files = await pickFiles();
    if (files.length)
      setQueued(q => ({ ...q, [peer]: [...(q[peer] ?? []), ...files] }));
  };

  const save = () => {
    const label = draft?.trim();
    if (label) onRename(label);
    setDraft(undefined);
  };

  return (
    // Top only: the tab bar already pads the bottom inset.
    <SafeAreaView style={_styles.screen} edges={['top']}>
      <ScrollView
        contentContainerStyle={_styles.scrollContent}
        refreshControl={
          refresh ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.mute}
              colors={[colors.accent]}
              progressBackgroundColor={colors.paper}
              accessibilityLabel="Refresh devices"
            />
          ) : undefined
        }
      >
        <View style={_styles.header}>
          <View style={_styles.headerRow}>
            <Text style={_styles.h1} accessibilityRole="header">
              WebDrop
            </Text>
            {transfer ? (
              <PressableScale
                style={_styles.touchTarget}
                onPress={() => setNotificationsOpen(true)}
                haptic="impactLight"
                accessibilityRole="button"
                accessibilityLabel={
                  finished.length
                    ? `Notifications, ${finished.length} finished transfer${
                        finished.length === 1 ? '' : 's'
                      }`
                    : 'Notifications, none'
                }
              >
                <Ionicons
                  name={
                    finished.length ? 'notifications-outline' : 'notifications'
                  }
                  size={24}
                  color={colors.ink}
                />
                {finished.length ? (
                  <View style={_styles.bellBadge}>
                    <Text style={_styles.bellBadgeText}>
                      {finished.length > 99 ? '99+' : finished.length}
                    </Text>
                  </View>
                ) : null}
              </PressableScale>
            ) : null}
          </View>
        </View>
        {transfer ? (
          <TransferList
            transfers={transfer.list}
            labelOf={labelOf}
            onAccept={transfer.onAccept}
            onDecline={transfer.onDecline}
            onCancel={transfer.onCancel}
            onResume={transfer.onResume}
          />
        ) : null}
        {transfer && notificationsOpen ? (
          <NotificationsSheet
            transfers={finished}
            labelOf={labelOf}
            onDismiss={transfer.onDismiss}
            onClose={() => setNotificationsOpen(false)}
          />
        ) : null}
        {/* Until the server's first device list, there is nothing to count. */}
        <SectionHeader
          title="Devices on this network"
          count={loading ? undefined : peers.length}
        />
        {loading ? <FindingDevices /> : null}
        {peers.map((peer, i) => {
          const self = peer.id === selfId;
          const editing = self && draft !== undefined;
          const trustedPeer = !self && trusted[peer.deviceUuid];
          const sendable = transfer && trustedPeer;
          const files = (sendable && queued[peer.id]) || [];
          return (
            <View key={peer.id}>
              <View
                style={[
                  _styles.listRow,
                  i === peers.length - 1 &&
                    !files.length &&
                    _styles.listRowLast,
                ]}
              >
                <View style={_styles.listRowBody}>
                  {editing ? (
                    <TextInput
                      value={draft}
                      onChangeText={setDraft}
                      onSubmitEditing={save}
                      maxLength={40} // labelSchema, DESIGN CO-10
                      autoFocus
                      accessibilityLabel="Device name"
                      style={[_styles.input, _styles.inputInRow]}
                    />
                  ) : (
                    <Text style={_styles.textName}>
                      {peer.label}
                      {self ? ' (you)' : ''}
                    </Text>
                  )}
                  <View style={_styles.metaRow}>
                    <Ionicons
                      name={PLATFORM_ICONS[peer.platform]}
                      size={13}
                      color={colors.mute}
                      accessibilityElementsHidden
                      importantForAccessibility="no"
                    />
                    <Text style={[_styles.textMeta, _styles.flxShrink]}>
                      {deviceMeta(peer.platform, peer.clientKind)}
                    </Text>
                    {/* The web's Trusted badge (Figure 28a). */}
                    {trustedPeer ? (
                      <View style={_styles.badge} accessibilityLabel="Trusted">
                        <Text style={_styles.badgeText}>Trusted</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
                {self ? (
                  <ActionButton
                    label={editing ? 'Save' : 'Edit'}
                    onPress={editing ? save : () => setDraft(peer.label)}
                    accessibilityLabel={
                      editing ? 'Save device name' : 'Rename this device'
                    }
                  />
                ) : selfId && !pairing && !trustedPeer ? (
                  <ActionButton
                    label="Pair"
                    variant="primary"
                    onPress={() => onPair(peer.id)}
                    accessibilityLabel={`Pair with ${peer.label}`}
                  />
                ) : sendable ? (
                  // A trusted peer skips the PIN: pick files; Send is below.
                  <ActionButton
                    label={files.length ? 'Add more' : 'Send'}
                    variant={files.length ? 'secondary' : 'primary'}
                    onPress={() => choose(peer.id)}
                    accessibilityLabel={`Choose files to send to ${peer.label}`}
                  />
                ) : null}
              </View>
              {files.length ? (
                <QueuedFiles
                  label={peer.label}
                  files={files}
                  onSend={() => {
                    transfer!.onSend(peer.id, files);
                    setQueued(({ [peer.id]: _, ...q }) => q);
                  }}
                  onRemove={n =>
                    setQueued(q => ({
                      ...q,
                      [peer.id]: files.filter((_, j) => j !== n),
                    }))
                  }
                />
              ) : null}
            </View>
          );
        })}
        {error ? (
          <Text style={[_styles.textHint, _styles.textAccent]}>{error}</Text>
        ) : null}
        {pairing ? (
          <PairingSheet
            key={pairing.peer} // a new peer starts with an empty PIN field
            pairing={pairing}
            // The peer may already be gone (`left`).
            label={
              peers.find(p => p.id === pairing.peer)?.label ?? 'Other device'
            }
            onRedeemPin={onRedeemPin}
            onClose={() => onClosePairing(pairing.peer)}
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
