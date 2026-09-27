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
  PIN_TTL_MS: z.coerce.number().int().positive().default(120_000),
  /** Max devices in one room (REQ-24 needs at least 10). */
  MAX_ROOM_PEERS: z.coerce.number().int().positive().default(20),
});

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
