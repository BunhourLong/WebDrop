/**
 * TURN credentials from Cloudflare Realtime TURN: one POST per request mints
 * short-lived ICE servers that die on their own after the TTL. The key ID and
 * API token stay on this server; errors never carry them.
 * Pure apart from the injected fetch: no socket.io, no env.
 */
import { turnCredentialsPayloadSchema } from '@shared/events';
import type {
  IceServerConfig,
  TurnCredentialsPayload,
} from '@shared/events';

export interface TurnConfig {
  /** Empty = TURN disabled. */
  keyId: string;
  apiToken: string;
  ttlMs: number;
}

const CLOUDFLARE_TURN_URL = 'https://rtc.live.cloudflare.com/v1/turn/keys';
const REQUEST_TIMEOUT_MS = 2_000;

export async function issueTurnCredentials(
  config: TurnConfig,
  fetchFn: typeof fetch = fetch,
  now = Date.now(),
): Promise<TurnCredentialsPayload> {
  const expiresAt = now + config.ttlMs;
  if (!config.keyId) return { iceServers: [], expiresAt };

  const url = `${CLOUDFLARE_TURN_URL}/${encodeURIComponent(config.keyId)}` +
    '/credentials/generate-ice-servers';
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        'Content-Type': 'application/json',
      },
      // Rounded up so the credentials never die before expiresAt.
      body: JSON.stringify({ ttl: Math.ceil(config.ttlMs / 1000) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    // Only the name: undici's header errors quote the bearer token.
    const name = error instanceof Error ? error.name : 'unknown';
    throw new Error(`Cloudflare TURN request failed (${name})`);
  }
  if (!response.ok) {
    throw new Error(`Cloudflare TURN answered ${response.status}`);
  }

  // Untrusted: only well-formed ICE servers reach a client. A JSON error is
  // dropped because its message quotes the body, which may hold credentials.
  const body: unknown = await response.json().catch(() => undefined);
  const iceServers = turnCredentialsPayloadSchema.shape.iceServers.safeParse(
    (body as { iceServers?: unknown } | null)?.iceServers,
  );
  // Browsers reject a turn: entry without credentials in setConfiguration,
  // which would break the connection instead of falling back to STUN.
  if (!iceServers.success || iceServers.data.some(lacksCredentials)) {
    throw new Error('Cloudflare TURN returned malformed ICE servers');
  }
  return { iceServers: iceServers.data, expiresAt };
}

function lacksCredentials(server: IceServerConfig): boolean {
  const urls = typeof server.urls === 'string' ? [server.urls] : server.urls;
  return (
    urls.some((url) => /^turns?:/i.test(url)) &&
    (!server.username || !server.credential)
  );
}
