import { useState } from 'react';
import { loadHistory, type TransferEntry } from '@webdrop/client';
import { storage } from '../../services/storage';
import TransferDetailScreen from './TransferDetailScreen';

/** One transfer from local history, from the route `#/history/transfer/<id>`. */
export default function TransferDetailContainer({ id }: { id: string }) {
  const [transfer] = useState(() =>
    loadHistory(storage).find(
      (e): e is TransferEntry => e.kind === 'transfer' && e.id === id,
    ),
  );
  return (
    <TransferDetailScreen
      transfer={transfer}
      onBack={() => (window.location.hash = '#/history')}
    />
  );
}
