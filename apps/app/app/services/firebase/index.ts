/**
 * This install's cloud layer, or null without google-services.json (the app
 * then runs as a guest). `environment.USE_FIREBASE_EMULATORS` points it at
 * the local emulators instead (`npm run firebase:emulators`).
 */
import { createCloud, type Cloud } from '@webdrop/client';
import { environment } from '@environments/environment';
import { storage } from 'services/storage/storage';
import { createNativeFirebase } from './client';

function init(): Cloud | null {
  const firebase = createNativeFirebase({
    // A release build never talks to the emulators.
    emulatorHost:
      __DEV__ && environment.USE_FIREBASE_EMULATORS
        ? environment.FIREBASE_EMULATOR_HOST
        : undefined,
  });
  if (!firebase) return null;
  return createCloud({
    store: firebase.store,
    auth: firebase.authPort,
    storage,
    // No connectivity API without a new native dependency. deleteAccount
    // still refuses offline before touching data: its re-authentication
    // needs the network and fails with `auth/network-request-failed`, which
    // becomes SessionError 'offline'.
    isOnline: () => true,
  });
}

export const cloud = init();
