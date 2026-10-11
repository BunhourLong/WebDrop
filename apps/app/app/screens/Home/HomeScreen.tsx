import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Peer } from '@shared/events';
import _styles from '@styles';

type Props = {
  peers: Peer[];
  selfId?: string;
  error?: string;
};

export default function HomeScreen({ peers, selfId, error }: Props) {
  return (
    // Top only: the tab bar already pads the bottom inset.
    <SafeAreaView style={_styles.screen} edges={['top']}>
      <View style={_styles.header}>
        <Text style={_styles.h1}>Home</Text>
      </View>
      <View style={_styles.sectionLabel}>
        <Text style={_styles.textLabel}>Devices on this network</Text>
        <Text style={_styles.textLabel}>{peers.length}</Text>
      </View>
      {peers.map((peer, i) => (
        <View
          key={peer.id}
          style={[
            _styles.listRow,
            i === peers.length - 1 && _styles.listRowLast,
          ]}
        >
          <View style={_styles.listRowBody}>
            <Text style={_styles.textName}>
              {peer.label}
              {peer.id === selfId ? ' (you)' : ''}
            </Text>
            <Text style={_styles.textMeta}>
              {peer.platform} · {peer.clientKind}
            </Text>
          </View>
        </View>
      ))}
      {error ? (
        <Text style={[_styles.textHint, _styles.textAccent]}>{error}</Text>
      ) : null}
    </SafeAreaView>
  );
}
