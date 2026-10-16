import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Pairing, TransferView, TrustedPeers } from '@webdrop/client';
import type { Peer, PeerId, Pin } from '@shared/events';
import _styles from '@styles';
import PairingSheet from 'components/PairingSheet';
import PressableScale from 'components/PressableScale';
import TransferList from 'components/TransferList';

/** File transfer (CO-4..9): trusted peers get "send"; offers and progress list. */
export type TransferControls = {
  list: TransferView[];
  /** Opens the file picker; the picked files are offered to `peer`. */
  onPick: (peer: PeerId) => void;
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

  const save = () => {
    const label = draft?.trim();
    if (label) onRename(label);
    setDraft(undefined);
  };

  return (
    // Top only: the tab bar already pads the bottom inset.
    <SafeAreaView style={_styles.screen} edges={['top']}>
      <View style={_styles.header}>
        <Text style={_styles.h1}>WebDrop</Text>
      </View>
      <View style={_styles.sectionLabel}>
        <Text style={_styles.textLabel}>Devices on this network</Text>
        <Text style={_styles.textLabel}>{peers.length}</Text>
      </View>
      {peers.map((peer, i) => {
        const self = peer.id === selfId;
        const editing = self && draft !== undefined;
        return (
          <View
            key={peer.id}
            style={[
              _styles.listRow,
              i === peers.length - 1 && _styles.listRowLast,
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
            ) : selfId && !pairing && !trusted[peer.deviceUuid] ? (
              <PressableScale
                style={_styles.listRowTrailing}
                onPress={() => onPair(peer.id)}
                haptic="impactLight"
                accessibilityRole="button"
              >
                <Text style={_styles.textLink}>pair</Text>
              </PressableScale>
            ) : transfer && trusted[peer.deviceUuid] ? (
              // A trusted peer skips the PIN: pick files, they're offered.
              <PressableScale
                style={_styles.listRowTrailing}
                onPress={() => transfer.onPick(peer.id)}
                haptic="impactLight"
                accessibilityRole="button"
                accessibilityLabel={`Send files to ${peer.label}`}
              >
                <Text style={_styles.textLink}>send</Text>
              </PressableScale>
            ) : null}
          </View>
        );
      })}
      {transfer ? (
        <TransferList
          transfers={transfer.list}
          labelOf={id => peers.find(p => p.id === id)?.label ?? 'Other device'}
          onAccept={transfer.onAccept}
          onDecline={transfer.onDecline}
          onCancel={transfer.onCancel}
          onDismiss={transfer.onDismiss}
        />
      ) : null}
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
    </SafeAreaView>
  );
}
