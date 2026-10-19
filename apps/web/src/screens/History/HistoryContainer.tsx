import { useState } from 'react';
import { loadTransfers } from '@webdrop/client';
import { storage } from '../../services/storage';
import HistoryScreen from './HistoryScreen';

/** Transfer history, read on each visit (the page mounts per visit). */
export default function HistoryContainer() {
  const [history] = useState(() => loadTransfers(storage));
  return <HistoryScreen history={history} />;
}
