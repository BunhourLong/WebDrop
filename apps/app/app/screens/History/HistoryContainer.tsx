import { useCallback, useState } from 'react';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { loadTransfers, type TransferEntry } from '@webdrop/client';
import type { RootStack } from 'navigation';
import { storage } from 'services/storage/storage';
import HistoryScreen from './HistoryScreen';

/** Every transfer, reloaded on focus; a tapped one pushes its files. */
export default function HistoryContainer() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const [transfers, setTransfers] = useState<TransferEntry[]>([]);

  useFocusEffect(useCallback(() => setTransfers(loadTransfers(storage)), []));

  return (
    <HistoryScreen
      transfers={transfers}
      onOpen={transfer => navigation.navigate('TransferDetail', { transfer })}
    />
  );
}
