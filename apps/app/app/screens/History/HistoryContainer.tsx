import { useCallback, useState } from 'react';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { loadTransfers, type TransferEntry } from '@webdrop/client';
import type { RootStack } from 'navigation';
import { storage } from 'services/storage/storage';
import HistoryScreen from './HistoryScreen';

/** Transfer history, reloaded on focus; a tapped row pushes its device. */
export default function HistoryContainer() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const [history, setHistory] = useState<TransferEntry[]>([]);

  useFocusEffect(useCallback(() => setHistory(loadTransfers(storage)), []));

  return (
    <HistoryScreen
      history={history}
      onOpen={deviceUuid =>
        navigation.navigate('HistoryDetail', { deviceUuid })
      }
    />
  );
}
