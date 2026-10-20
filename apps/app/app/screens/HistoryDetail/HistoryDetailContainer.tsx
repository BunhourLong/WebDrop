import { useState } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { loadTransfers } from '@webdrop/client';
import type { RootStack } from 'navigation';
import { storage } from 'services/storage/storage';
import HistoryDetailScreen from './HistoryDetailScreen';

/** The transfers with one device. */
export default function HistoryDetailContainer({
  route,
  navigation,
}: NativeStackScreenProps<RootStack, 'HistoryDetail'>) {
  const { deviceUuid } = route.params;
  const [entries] = useState(() =>
    loadTransfers(storage).filter(e => e.deviceUuid === deviceUuid),
  );
  return (
    <HistoryDetailScreen
      entries={entries}
      onBack={navigation.goBack}
      onOpen={id => navigation.navigate('TransferDetail', { id })}
    />
  );
}
