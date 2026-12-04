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
  /** Optional bind host (empty = all interfaces). */
  HOST: z.string().trim().default(''),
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
   * TURN fallback via Cloudflare Realtime TURN: the TURN key's ID and API
   * token from the Cloudflare dashboard. Empty = no TURN. Server-only: never
   * sent, never logged.
   */
  CLOUDFLARE_TURN_KEY_ID: z.string().trim().default(''),
  CLOUDFLARE_TURN_API_TOKEN: z.string().trim().default(''),
  /**
   * How long issued TURN credentials stay valid, in milliseconds. Sent to
   * Cloudflare as whole seconds, rounded up.
   */
  TURN_CREDENTIAL_TTL_MS: z.coerce
    .number()
    .int()
    .positive()
    .max(172_800_000) // Cloudflare's maximum TTL: 48 hours.
    .default(3_600_000),
}).refine(
  (e) =>
    (e.CLOUDFLARE_TURN_KEY_ID.length > 0) ===
    (e.CLOUDFLARE_TURN_API_TOKEN.length > 0),
  {
    message:
      'set both CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_API_TOKEN, ' +
      'or neither',
    path: ['CLOUDFLARE_TURN_API_TOKEN'],
  },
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
