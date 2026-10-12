import { useState } from 'react';
import { loadHistory } from '@webdrop/client';
import { storage } from '../../services/storage';
import HistoryDetailScreen from './HistoryDetailScreen';

/** One device's history, from the route `#/history/<deviceUuid>`. */
export default function HistoryDetailContainer({
  deviceUuid,
}: {
  deviceUuid: string;
}) {
  const [entries] = useState(() =>
    loadHistory(storage).filter(e => e.deviceUuid === deviceUuid),
  );
  return (
    <HistoryDetailScreen
      entries={entries}
      onBack={() => (window.location.hash = '#/history')}
    />
  );
}
