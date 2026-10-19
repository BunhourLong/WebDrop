import { useState } from 'react';
import { loadTransfers } from '@webdrop/client';
import { storage } from '../../services/storage';
import HistoryDetailScreen from './HistoryDetailScreen';

/** One device's history, from the route `#/history/<deviceUuid>`. */
export default function HistoryDetailContainer({
  deviceUuid,
}: {
  deviceUuid: string;
}) {
  const [entries] = useState(() =>
    loadTransfers(storage).filter(e => e.deviceUuid === deviceUuid),
  );
  return (
    <HistoryDetailScreen
      entries={entries}
      onBack={() => (window.location.hash = '#/history')}
    />
  );
}
