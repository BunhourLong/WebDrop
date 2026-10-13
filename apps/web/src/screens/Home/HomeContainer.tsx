import { useState } from 'react';
import { useRoom } from '@webdrop/client';
import { loadThisDevice } from '../../device';
import { environment } from '../../environment';
import { cloud } from '../../services/firebase';
import { storage } from '../../services/storage';
import HomeScreen from './HomeScreen';

/** Joins the network room on mount, keeps the peer list live, pairs. */
export default function HomeContainer() {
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
