import { useState } from 'react';
import { useRoom } from '@webdrop/client';
import { loadThisDevice } from '../../device';
import { environment } from '../../environment';
import { cloud } from '../../services/firebase';
import { storage } from '../../services/storage';
import { useActiveTab } from '../../useActiveTab';
import HomeScreen from './HomeScreen';

/** One tab per browser joins the room; the others wait for it to close. */
export default function HomeContainer() {
  const active = useActiveTab();
  if (active === undefined) return null;
  if (active) return <Room />;
  return (
    <main className="screen">
      <h1 className="title">WebDrop</h1>
      <p className="hint">
        WebDrop is open in another tab. Close it to use this one.
      </p>
    </main>
  );
}

/** Joins the network room on mount, keeps the peer list live, pairs. */
function Room() {
  const [device] = useState(loadThisDevice);
  const { rename, pair, redeemPin, closePairing, ...room } = useRoom(
    environment.SIGNALLING_URL,
    device,
    storage,
    cloud?.roomHooks,
  );
  return (
    <HomeScreen
      {...room}
      onRename={rename}
      onPair={pair}
      onRedeemPin={redeemPin}
      onClosePairing={closePairing}
    />
  );
}
