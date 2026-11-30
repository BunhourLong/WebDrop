/**
 * Typed environment loader. Parsed once at boot; a bad value fails fast here
 * rather than surfacing as a confusing runtime error later.
 *
 * See .env.example for the expected keys.
 */
import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  /** Comma-separated list, e.g. "http://localhost:8081,http://localhost:19006". */
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    ),
  /** How long a pairing PIN stays redeemable, in milliseconds. */
  PIN_TTL_MS: z.coerce.number().int().positive().default(60_000),
  /**
   * pairing:create-pin per socket per PIN_RATE_WINDOW_MS. Each one pops a
   * request on someone's screen, so a device can't spam the room.
   */
  PIN_RATE_LIMIT: z.coerce.number().int().positive().default(5),
  PIN_RATE_WINDOW_MS: z.coerce.number().int().positive().default(30_000),
  /** Max devices in one room (REQ-24 needs at least 10). */
  MAX_ROOM_PEERS: z.coerce.number().int().positive().default(20),
  /**
   * Proxies in front of the server that append to X-Forwarded-For. 0 = none:
   * the header is ignored, since a client could forge it to pick a room.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  /**
   * A header the edge proxy overwrites with the visitor's IP, e.g.
   * `cf-connecting-ip` behind Cloudflare (Render's onrender.com is). Read
   * before X-Forwarded-For. Empty = not used.
   */
  CLIENT_IP_HEADER: z
    .string()
    .trim()
    .toLowerCase()
    .default(''),
  /**
   * TURN fallback (coturn `use-auth-secret`). Comma-separated, e.g.
   * "turn:turn.example.com:3478,turns:turn.example.com:5349". Empty = no TURN.
   */
  TURN_URLS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((url) => url.trim())
        .filter((url) => url.length > 0),
    ),
  /** coturn's static-auth-secret. Server-only: never sent, never logged. */
  TURN_SECRET: z.string().default(''),
  /** How long issued TURN credentials stay valid, in milliseconds. */
  TURN_CREDENTIAL_TTL_MS: z.coerce.number().int().positive().default(3_600_000),
}).refine(
  (e) => (e.TURN_URLS.length > 0) === (e.TURN_SECRET.length > 0),
  { message: 'set both TURN_URLS and TURN_SECRET, or neither', path: ['TURN_SECRET'] },
);

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }

  return parsed.data;
}

export const env: Env = loadEnv();
