/**
 * Environment constants. Mirrors egdi-v2's environments/environment.tsx.
 * Imported as `@environments/environment`.
 *
 * Values come from apps/app/.env (see .env.example). The Supabase anon key is
 * public-safe by design; never put a service-role key here.
 */
export const environment = {
  SUPABASE_URL: '',
  SUPABASE_ANON_KEY: '',
  SIGNALLING_URL: 'https://webdrop-tmzh.onrender.com',
} as const;

export type Environment = typeof environment;
