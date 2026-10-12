import { useCallback, useState } from 'react';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { loadHistory, type HistoryEntry } from '@webdrop/client';
import type { RootStack } from 'navigation';
import { storage } from 'services/storage/storage';
import HistoryScreen from './HistoryScreen';

/** Pairing history, reloaded on focus; a tapped row pushes its device. */
export default function HistoryContainer() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  useFocusEffect(useCallback(() => setHistory(loadHistory(storage)), []));

  return (
    <HistoryScreen
      history={history}
      onOpen={deviceUuid =>
        navigation.navigate('HistoryDetail', { deviceUuid })
      }
    />
  );
}
