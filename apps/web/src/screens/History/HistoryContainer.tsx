import { useState } from 'react';
import { loadHistory } from '@webdrop/client';
import { storage } from '../../services/storage';
import HistoryScreen from './HistoryScreen';

/** Pairing history, read on each visit (the page mounts per visit). */
export default function HistoryContainer() {
  const [history] = useState(() => loadHistory(storage));
  return <HistoryScreen history={history} />;
}
