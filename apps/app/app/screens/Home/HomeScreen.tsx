import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Peer } from '@shared/events';
import _styles from '@styles';

type Props = {
  peers: Peer[];
  selfId?: string;
  error?: string;
  onRename: (label: string) => void;
};

export default function HomeScreen({ peers, selfId, error, onRename }: Props) {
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
              </Text>
            </View>
            {self ? (
              <Pressable
                style={_styles.listRowTrailing}
                onPress={editing ? save : () => setDraft(peer.label)}
                accessibilityRole="button"
              >
                <Text style={_styles.textLink}>
                  {editing ? 'save' : 'edit'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {error ? (
        <Text style={[_styles.textHint, _styles.textAccent]}>{error}</Text>
      ) : null}
    </SafeAreaView>
  );
}
