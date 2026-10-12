import { useState } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { loadHistory } from '@webdrop/client';
import type { RootStack } from 'navigation';
import { storage } from 'services/storage/storage';
import HistoryDetailScreen from './HistoryDetailScreen';

/** One device's history, pushed from the History tab. */
export default function HistoryDetailContainer({
  route,
  navigation,
}: NativeStackScreenProps<RootStack, 'HistoryDetail'>) {
  const { deviceUuid } = route.params;
  const [entries] = useState(() =>
    loadHistory(storage).filter(e => e.deviceUuid === deviceUuid),
  );
  return <HistoryDetailScreen entries={entries} onBack={navigation.goBack} />;
}
