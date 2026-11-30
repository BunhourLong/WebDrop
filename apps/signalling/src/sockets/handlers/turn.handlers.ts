/**
 * turn:credentials — short-lived TURN credentials for the WebRTC fallback.
 * Socket only; the credential maths lives in turn.service.
 */
import { EVENTS } from '@shared/events';
import type { AckFn, PeerId, TurnCredentialsPayload } from '@shared/events';
import { env } from '../../config/env.js';
import type { AppSocket } from '../types.js';
import * as roomService from '../../services/room.service.js';
import { issueTurnCredentials } from '../../services/turn.service.js';
import type { TurnConfig } from '../../services/turn.service.js';
import { createRateLimiter } from '../../utils/rateLimit.js';
import { fail, ok } from '../../utils/socket.utils.js';

/** Per socket: enough for ICE restarts, too few to farm relay credentials. */
export const TURN_RATE_LIMIT = 10;
export const TURN_RATE_WINDOW_MS = 60_000;

/** Keyed by socket id; cleared on disconnect (forgetTurnRequests). */
const turnRequests = createRateLimiter(TURN_RATE_LIMIT, TURN_RATE_WINDOW_MS);

const envConfig: TurnConfig = {
  urls: env.TURN_URLS,
  secret: env.TURN_SECRET,
  ttlMs: env.TURN_CREDENTIAL_TTL_MS,
};

export function registerTurnHandlers(
  socket: AppSocket,
  config: TurnConfig = envConfig,
): void {
  const me = socket.data.peerId;

  // The contract is (ack); take the last arg so a stray payload before it
  // doesn't leave the caller waiting for a timeout.
  socket.on(EVENTS.turn.credentials, (...args: unknown[]) => {
    const ack = args.at(-1) as AckFn<TurnCredentialsPayload> | undefined;
    if (typeof ack !== 'function') return;

    // Relay bandwidth costs money: only devices in a room get credentials.
    if (!roomService.roomOf(me)) {
      return ack(fail('NOT_IN_ROOM', 'Join a room first'));
    }
    if (!turnRequests.take(me)) {
      return ack(fail('RATE_LIMITED', 'Too many TURN requests; wait a moment'));
    }
    ack(ok(issueTurnCredentials(config, me)));
  });
}

/** On disconnect: the socket id is never reused, so its count can go. */
export function forgetTurnRequests(peerId: PeerId): void {
  turnRequests.forget(peerId);
}
