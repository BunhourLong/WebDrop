import { Platform } from 'react-native';
import { useRoom, type Device } from '@webdrop/client';
import { environment } from '@environments/environment';
import { storage } from 'services/storage/storage';
import HomeScreen from './HomeScreen';

// ponytail: placeholder identity until SP2 ships the stored device UUID +
// label (DESIGN `webdrop.device`). Hermes has no crypto to mint one here.
const DEVICE = Platform.select<Device>({
  ios: {
    deviceUuid: '00000000-0000-4000-8000-000000000003',
    label: 'iPhone',
    platform: 'ios',
    clientKind: 'iOS app',
  },
  default: {
    deviceUuid: '00000000-0000-4000-8000-000000000001',
    label: 'Android phone',
    platform: 'android',
    clientKind: 'Android app',
  },
});

/** Joins the network room on mount, keeps the peer list live, pairs. */
export default function HomeContainer() {
  const { rename, pair, redeemPin, closePairing, ...room } = useRoom(
    environment.SIGNALLING_URL,
    DEVICE,
    storage,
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
