import { FlatList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { TrustedPeers } from '@webdrop/client';
import _styles from '@styles';
import PressableScale from 'components/PressableScale';

type Props = {
  trusted: TrustedPeers;
  onForget: (peerUuid: string) => void;
};

/** UC-9: the trusted devices, most recently used first; any can be removed. */
export default function SettingsScreen({ trusted, onForget }: Props) {
  const peers = Object.entries(trusted).sort(
    ([, a], [, b]) => b.lastUsedAt - a.lastUsedAt,
  );
  return (
    <SafeAreaView style={_styles.screen} edges={['top']}>
      <View style={_styles.header}>
        <Text style={_styles.h1}>Settings</Text>
      </View>
      <View style={_styles.sectionLabel}>
        <Text style={_styles.textLabel}>Trusted devices</Text>
        <Text style={_styles.textLabel}>{peers.length}</Text>
      </View>
      <FlatList
        data={peers}
        keyExtractor={([uuid]) => uuid}
        renderItem={({ item: [uuid, peer], index }) => (
          <View
            style={[
              _styles.listRow,
              index === peers.length - 1 && _styles.listRowLast,
            ]}
          >
            <View style={_styles.listRowBody}>
              <Text style={_styles.textName}>{peer.label}</Text>
              <Text style={_styles.textMeta}>
                {peer.platform} · paired{' '}
                {new Date(peer.pairedAt).toLocaleDateString()}
              </Text>
            </View>
            <PressableScale
              style={_styles.listRowTrailing}
              onPress={() => onForget(uuid)}
              haptic="impactLight"
              accessibilityRole="button"
              accessibilityLabel={`Remove ${peer.label}`}
            >
              <Text style={_styles.textLink}>remove</Text>
            </PressableScale>
          </View>
        )}
        ListEmptyComponent={
          <Text style={_styles.textHint}>
            No trusted devices. Pair with one on Home and it shows here.
          </Text>
        }
        ListFooterComponent={
          <Text style={_styles.textHint}>
            A removed device needs a new PIN the next time you pair.
          </Text>
        }
      />
    </SafeAreaView>
  );
}
