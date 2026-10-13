/**
 * This browser's cloud layer, or null when Firebase isn't configured (no
 * VITE_FIREBASE_* in apps/web/.env): the app then runs as a guest, as before.
 *
 * VITE_USE_FIREBASE_EMULATORS=true uses the local emulators (project
 * demo-webdrop) instead; start them with `npm run firebase:emulators`.
 */
import { createCloud, type Cloud } from '@webdrop/client';
import type { FirebaseOptions } from 'firebase/app';
import { storage } from '../storage';
import { createWebFirebase } from './client';

const env = import.meta.env;

export const EMULATOR_PROJECT_ID = 'demo-webdrop';

function firebaseOptions(): {
  config: FirebaseOptions;
  emulatorHost?: string;
} | null {
  if (env.VITE_USE_FIREBASE_EMULATORS === 'true') {
    return {
      config: { apiKey: 'demo-api-key', projectId: EMULATOR_PROJECT_ID },
      emulatorHost: env.VITE_FIREBASE_EMULATOR_HOST || '127.0.0.1',
    };
  }
  if (!env.VITE_FIREBASE_API_KEY || !env.VITE_FIREBASE_PROJECT_ID) return null;
  return {
    config: {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: env.VITE_FIREBASE_APP_ID,
    },
  };
}

function init(): Cloud | null {
  const options = firebaseOptions();
  if (!options) return null;
  const firebase = createWebFirebase(options);
  return createCloud({
    store: firebase.store,
    auth: firebase.authPort,
    storage,
    isOnline: () => navigator.onLine,
  });
}

export const cloud = init();
