import { useState } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { loadHistory, type TransferEntry } from '@webdrop/client';
import type { RootStack } from 'navigation';
import { storage } from 'services/storage/storage';
import TransferDetailScreen from './TransferDetailScreen';

/** One transfer from local history, pushed from a history row. */
export default function TransferDetailContainer({
  route,
  navigation,
}: NativeStackScreenProps<RootStack, 'TransferDetail'>) {
  const { id } = route.params;
  const [transfer] = useState(() =>
    loadHistory(storage).find(
      (e): e is TransferEntry => e.kind === 'transfer' && e.id === id,
    ),
  );
  return (
    <TransferDetailScreen transfer={transfer} onBack={navigation.goBack} />
  );
}
