import { useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Pairing, TransferView, TrustedPeers } from '@webdrop/client';
import type { Peer, PeerId, Pin } from '@shared/events';
import _styles from '@styles';
import PairingSheet from 'components/PairingSheet';
import PressableScale from 'components/PressableScale';
import QueuedFiles from 'components/QueuedFiles';
import TransferList from 'components/TransferList';
import { pickFiles, type PickedFile } from 'services/files/pick';

/** File transfer: trusted peers get "send"; offers and progress list. */
export type TransferControls = {
  list: TransferView[];
  onSend: (peer: PeerId, files: PickedFile[]) => void;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
  onCancel: (id: string) => void;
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
  transfer,
}: Props) {
  // The label being typed for your own row; undefined when not editing.
  const [draft, setDraft] = useState<string>();

  // Files picked per peer, held until the user presses send.
  const [queued, setQueued] = useState<Record<PeerId, PickedFile[]>>({});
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
      <ScrollView contentContainerStyle={_styles.scrollContent}>
        <View style={_styles.header}>
          <Text style={_styles.h1}>WebDrop</Text>
        </View>
        {transfer ? (
          <TransferList
            transfers={transfer.list}
            labelOf={id =>
              peers.find(p => p.id === id)?.label ?? 'Other device'
            }
            onAccept={transfer.onAccept}
            onDecline={transfer.onDecline}
            onCancel={transfer.onCancel}
            onDismiss={transfer.onDismiss}
          />
        ) : null}
        <View style={_styles.sectionLabel}>
          <Text style={_styles.textLabel}>Devices on this network</Text>
          <Text style={_styles.textLabel}>{peers.length}</Text>
        </View>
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
                  <Text style={_styles.textMeta}>
                    {peer.platform} · {peer.clientKind}
                    {trusted[peer.deviceUuid] && !self ? ' · trusted' : ''}
                  </Text>
                </View>
                {self ? (
                  <PressableScale
                    style={_styles.listRowTrailing}
                    onPress={editing ? save : () => setDraft(peer.label)}
                    haptic="impactLight"
                    accessibilityRole="button"
                  >
                    <Text style={_styles.textLink}>
                      {editing ? 'save' : 'edit'}
                    </Text>
                  </PressableScale>
                ) : selfId && !pairing && !trustedPeer ? (
                  <PressableScale
                    style={_styles.listRowTrailing}
                    onPress={() => onPair(peer.id)}
                    haptic="impactLight"
                    accessibilityRole="button"
                  >
                    <Text style={_styles.textLink}>pair</Text>
                  </PressableScale>
                ) : sendable ? (
                  // A trusted peer skips the PIN: pick files, then send.
                  <View
                    style={[
                      _styles.listRowTrailing,
                      _styles.rowCenter,
                      _styles.gapLg,
                    ]}
                  >
                    <PressableScale
                      onPress={() => choose(peer.id)}
                      haptic="impactLight"
                      accessibilityRole="button"
                      accessibilityLabel={`Choose files for ${peer.label}`}
                    >
                      <Text style={_styles.textLink}>
                        {files.length ? 'add' : 'send'}
                      </Text>
                    </PressableScale>
                    {files.length ? (
                      <PressableScale
                        onPress={() => {
                          transfer.onSend(peer.id, files);
                          setQueued(({ [peer.id]: _, ...q }) => q);
                        }}
                        haptic="impactMedium"
                        accessibilityRole="button"
                        accessibilityLabel={`Send ${files.length} file${
                          files.length === 1 ? '' : 's'
                        } to ${peer.label}`}
                      >
                        <Text style={_styles.textLink}>
                          send {files.length}
                        </Text>
                      </PressableScale>
                    ) : null}
                  </View>
                ) : null}
              </View>
              {files.length ? (
                <QueuedFiles
                  files={files}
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
