/**
 * Supabase client singleton.
 *
 * Stub — install with:
 *   npm i -w @webdrop/app @supabase/supabase-js
 * then:
 *   import { createClient } from '@supabase/supabase-js';
 *
 * Credentials come from @environments/environment (see apps/app/.env.example).
 * The anon key is public-safe; never ship a service-role key in the app.
 */
import { environment } from '@environments/environment';

export interface SupabaseClientOptions {
  url: string;
  anonKey: string;
}

export const supabaseOptions: SupabaseClientOptions = {
  url: environment.SUPABASE_URL,
  anonKey: environment.SUPABASE_ANON_KEY,
};

export function getSupabaseClient(): never {
  throw new Error('supabase/client: not implemented');
}
