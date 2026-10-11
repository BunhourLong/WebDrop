import { Platform } from 'react-native';
import { useRoom, type Device } from '@webdrop/client';
import { environment } from '@environments/environment';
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

/** Joins the network room on mount and keeps the peer list live. */
export default function HomeContainer() {
  const { peers, selfId, error, rename } = useRoom(
    environment.SIGNALLING_URL,
    DEVICE,
  );
  return (
    <HomeScreen
      peers={peers}
      selfId={selfId}
      error={error}
      onRename={rename}
    />
  );
}
