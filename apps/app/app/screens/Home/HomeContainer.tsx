import { useEffect, useState } from 'react';
import { Platform as RN } from 'react-native';
import type { Peer, Platform } from '@shared/events';
import { environment } from '@environments/environment';
import { createSignallingClient } from 'services/signaling/signaling.client';
import HomeScreen from './HomeScreen';

function webOs(): Platform {
  const ua =
    (globalThis as { navigator?: { userAgent?: string } }).navigator
      ?.userAgent ?? '';
  if (/Windows/.test(ua)) return 'windows';
  if (/Mac/.test(ua)) return 'macos';
  return 'linux';
}

type Device = {
  uuid: string;
  label: string;
  platform: Platform;
  clientKind: string;
};

// ponytail: placeholder identity until SP2 ships the stored device UUID +
// label (DESIGN `webdrop.device`). Hermes has no crypto to mint one here.
const DEVICE = RN.select<Device>({
  android: {
    uuid: '00000000-0000-4000-8000-000000000001',
    label: 'Android phone',
    platform: 'android',
    clientKind: 'Android app',
  },
  ios: {
    uuid: '00000000-0000-4000-8000-000000000003',
    label: 'iPhone',
    platform: 'ios',
    clientKind: 'iOS app',
  },
  default: {
    uuid: '00000000-0000-4000-8000-000000000002',
    label: 'Web browser',
    platform: webOs(),
    clientKind: 'browser',
  },
});

/** Joins the network room on mount and keeps the peer list live. */
export default function HomeContainer() {
  const [peers, setPeers] = useState<Peer[]>([]);
  const [selfId, setSelfId] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const client = createSignallingClient({ url: environment.SIGNALLING_URL });
    // Read the id on every push: a reconnect is a new socket, so a new id.
    client.socket.on('room:peers', state => {
      setPeers(state.peers);
      setSelfId(client.socket.id);
      setError(undefined);
    });
    client
      .joinRoom({
        schemaVersion: 1,
        deviceUuid: DEVICE.uuid,
        label: DEVICE.label,
        platform: DEVICE.platform,
        clientKind: DEVICE.clientKind,
      })
      .catch((e: Error) => setError(e.message));
    return () => client.disconnect();
  }, []);

  return <HomeScreen peers={peers} selfId={selfId} error={error} />;
}
