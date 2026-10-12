/**
 * Environment constants. Mirrors egdi-v2's environments/environment.tsx.
 * Imported as `@environments/environment`.
 *
 * Values come from apps/app/.env (see .env.example). Firebase config is in the
 * native google-services.json / GoogleService-Info.plist, not here.
 */
export const environment = {
  SIGNALLING_URL: 'https://webdrop-tmzh.onrender.com',
} as const;

export type Environment = typeof environment;
