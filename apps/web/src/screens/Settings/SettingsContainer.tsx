import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  LIST_DATA_TYPE,
  useFetchDataSelector,
  useTrustedPeers,
  type AuthUser,
} from '@webdrop/client';
import { cloud } from '../../services/firebase';
import { loadThisDevice } from '../../device';
import { storage } from '../../services/storage';
import SettingsScreen from './SettingsScreen';

/** Trusted devices, plus the signed-in account and the devices on it. */
export default function SettingsContainer() {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<AuthUser | null>(
    () => cloud?.session.currentSession() ?? null,
  );
  const { trusted, forget } = useTrustedPeers(storage, cloud?.roomHooks);
  const signedIn = Boolean(session && !session.isAnonymous);
  const devices = useFetchDataSelector(
    { listType: LIST_DATA_TYPE.DEVICES },
    signedIn,
  );

  const signOut = async () => {
    await cloud?.session.signOut();
    // A guest is an anonymous account, not "no session": signing in again
    // links the provider to this device instead of replacing it.
    await cloud?.session.start().catch(() => {});
    queryClient.clear();
    setSession(cloud?.session.currentSession() ?? null);
  };

  return (
    <SettingsScreen
      trusted={trusted}
      onForget={forget}
      account={{
        signedIn,
        email: session?.email ?? null,
        name: session?.displayName ?? null,
        devices: devices.data?.pages.flatMap(page => page.results) ?? [],
        devicesLoading: devices.isLoading,
        localDeviceUuid: loadThisDevice().deviceUuid,
        onSignOut: () => {
          void signOut();
        },
      }}
    />
  );
}
