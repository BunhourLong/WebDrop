/**
 * TURN credentials, coturn's `use-auth-secret` scheme (the "TURN REST API"):
 * username = "<expiry unix seconds>:<user>", credential =
 * base64(HMAC-SHA1(secret, username)). coturn recomputes the HMAC itself, so
 * the secret never leaves this server and each credential dies on its own.
 * Pure: no socket.io, no env.
 */
import { createHmac } from 'node:crypto';
import type { TurnCredentialsPayload } from '@shared/events';

export interface TurnConfig {
  /** Empty = TURN disabled. */
  urls: string[];
  secret: string;
  ttlMs: number;
}

export function issueTurnCredentials(
  config: TurnConfig,
  user: string,
  now = Date.now(),
): TurnCredentialsPayload {
  if (config.urls.length === 0) {
    return { iceServers: [], expiresAt: now + config.ttlMs };
  }

  const expirySeconds = Math.floor((now + config.ttlMs) / 1000);
  const username = `${expirySeconds}:${user}`;
  const credential = createHmac('sha1', config.secret)
    .update(username)
    .digest('base64');
  return {
    iceServers: [{ urls: config.urls, username, credential }],
    expiresAt: expirySeconds * 1000,
  };
}
