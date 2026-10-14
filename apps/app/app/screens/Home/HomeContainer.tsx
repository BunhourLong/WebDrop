import { useState } from 'react';
import { Platform } from 'react-native';
import { loadDevice, useRoom, type Device } from '@webdrop/client';
import { environment } from '@environments/environment';
import { cloud } from 'services/firebase';
import { storage } from 'services/storage/storage';
import HomeScreen from './HomeScreen';

const FRESH = Platform.select<Omit<Device, 'deviceUuid'>>({
  ios: { label: 'iPhone', platform: 'ios', clientKind: 'iOS app' },
  default: {
    label: 'Android phone',
    platform: 'android',
    clientKind: 'Android app',
  },
});

/** Joins the network room on mount, keeps the peer list live, pairs. */
export default function HomeContainer() {
  // This install's identity (`webdrop.device`), read per mount so a saved
  // rename is picked up.
  const [device] = useState(() => loadDevice(storage, FRESH));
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
