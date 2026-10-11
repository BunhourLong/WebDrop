import { useEffect, useState } from 'react';
import { Platform as RN } from 'react-native';
import type { Peer, Platform } from '@shared/events';
import { environment } from '@environments/environment';
import { createSignallingClient } from 'services/signaling/signaling.client';
import HomeScreen from './HomeScreen';

const isWeb = RN.OS === 'web';

// ponytail: placeholder identity until SP2 ships the stored device UUID +
// label (DESIGN `webdrop.device`). Hermes has no crypto to mint one here.
const DEVICE_UUID = isWeb
  ? '00000000-0000-4000-8000-000000000002'
  : '00000000-0000-4000-8000-000000000001';

function webOs(): Platform {
  const ua =
    (globalThis as { navigator?: { userAgent?: string } }).navigator
      ?.userAgent ?? '';
  if (/Windows/.test(ua)) return 'windows';
  if (/Mac/.test(ua)) return 'macos';
  return 'linux';
}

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
        deviceUuid: DEVICE_UUID,
        label: isWeb ? 'Web browser' : 'Android phone',
        platform: isWeb ? webOs() : 'android',
        clientKind: isWeb ? 'browser' : 'Android app',
      })
      .catch((e: Error) => setError(e.message));
    return () => client.disconnect();
  }, []);

  return <HomeScreen peers={peers} selfId={selfId} error={error} />;
}
