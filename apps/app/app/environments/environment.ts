/**
 * Environment constants. Mirrors egdi-v2's environments/environment.tsx.
 * Imported as `@environments/environment`.
 *
 * Values come from apps/app/.env (see .env.example). Firebase config is in the
 * native google-services.json / GoogleService-Info.plist, not here.
 */
export const environment = {
  SIGNALLING_URL: 'https://webdrop-tmzh.onrender.com',
  /**
   * WebRTC ICE servers (same default as apps/web). STUN helps when local
   * addresses are hidden; empty = local network only.
   */
  ICE_SERVERS: ['stun:stun.l.google.com:19302'] as string[],
  /** Force relay on Android debug builds when verifying a TURN deployment. */
  FORCE_TURN_RELAY: false,
  /**
   * true: use the local Firebase emulators (`npm run firebase:emulators`)
   * instead of the project in google-services.json. Debug builds only.
   */
  USE_FIREBASE_EMULATORS: false,
  /** The computer running the emulators, as the Android emulator sees it. */
  FIREBASE_EMULATOR_HOST: '10.0.2.2',
} as const;

export type Environment = typeof environment;
