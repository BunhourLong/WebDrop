/**
 * PIN pairing events. Socket/io only — the PIN logic lives in pairing.service.
 */
import {
  EVENTS,
  cancelPairingPayloadSchema,
  createPinPayloadSchema,
  forgetPairingPayloadSchema,
  redeemPinPayloadSchema,
} from '@shared/events';
import type { PairingFailedPayload, PeerId } from '@shared/events';
import { env } from '../../config/env.js';
import type { AppServer, AppSocket } from '../types.js';
import * as pairingService from '../../services/pairing.service.js';
import * as roomService from '../../services/room.service.js';
import { logger } from '../../utils/logger.js';
import { createRateLimiter } from '../../utils/rateLimit.js';
import { fail, ok, parsePayload } from '../../utils/socket.utils.js';

/** Keyed by socket id; cleared on disconnect (forgetPinRequests). */
const pinRequests = createRateLimiter(
  env.PIN_RATE_LIMIT,
  env.PIN_RATE_WINDOW_MS,
);

export function registerPairingHandlers(io: AppServer, socket: AppSocket): void {
  const me = socket.data.peerId;

  socket.on(EVENTS.pairing.createPin, (payload, ack) => {
    const input = parsePayload(createPinPayloadSchema, payload, ack);
    if (!input) return;
    if (!pinRequests.take(me)) {
      return ack(
        fail('RATE_LIMITED', 'Too many pairing requests; wait a moment'),
      );
    }

    try {
      // The PIN goes to the sender only (the ack); the target just gets asked.
      ack(ok(pairingService.issuePin(me, input.to)));
      io.to(input.to).emit(EVENTS.pairing.request, { from: me });
    } catch (error) {
      if (error instanceof roomService.RoomError) {
        return ack(fail(error.code, error.message));
      }
      logger.error({ err: error }, 'pairing:create-pin failed');
      ack(fail('INTERNAL', 'Could not issue PIN'));
    }
  });

  socket.on(EVENTS.pairing.redeemPin, (payload, ack) => {
    const input = parsePayload(redeemPinPayloadSchema, payload, ack);
    if (!input) return;
    const { from } = input;

    try {
      // Single use: redeem consumes the PIN.
      const result = pairingService.redeemPin(from, me, input.pin);

      if (result.ok) {
        ack(ok(null));
        io.to(from).emit(EVENTS.pairing.paired, { peer: me });
        socket.emit(EVENTS.pairing.paired, { peer: from });
      } else if (result.reason === 'PIN_EXPIRED') {
        ack(fail(result.reason, 'That PIN has expired'));
        notifyFailed(io, from, me, 'expired');
      } else if (result.reason === 'NO_PIN') {
        ack(fail('PIN_INVALID', 'No PIN to redeem', { attemptsLeft: 0 }));
      } else {
        ack(
          fail(result.reason, 'That PIN is not valid', {
            attemptsLeft: result.attemptsLeft,
          }),
        );
        if (result.attemptsLeft === 0) notifyFailed(io, from, me, 'attempts');
      }
    } catch (error) {
      logger.error({ err: error }, 'pairing:redeem-pin failed');
      ack(fail('INTERNAL', 'Could not redeem PIN'));
    }
  });

  socket.on(EVENTS.pairing.cancel, (payload, ack) => {
    const input = parsePayload(cancelPairingPayloadSchema, payload, ack);
    if (!input) return;

    try {
      // Only someone we were pairing with is told: no messages to strangers.
      if (pairingService.cancelPairing(me, input.peer)) {
        notifyFailed(io, input.peer, me, 'cancelled');
      }
      ack(ok(null));
    } catch (error) {
      logger.error({ err: error }, 'pairing:cancel failed');
      ack(fail('INTERNAL', 'Could not cancel pairing'));
    }
  });

  socket.on(EVENTS.pairing.forget, (payload, ack) => {
    const input = parsePayload(forgetPairingPayloadSchema, payload, ack);
    if (!input) return;

    try {
      // Only a device in our room: no messages to strangers.
      pairingService.sharedRoom(me, input.peer);
      io.to(input.peer).emit(EVENTS.pairing.forgotten, { peer: me });
      ack(ok(null));
    } catch (error) {
      if (error instanceof roomService.RoomError) {
        return ack(fail(error.code, error.message));
      }
      logger.error({ err: error }, 'pairing:forget failed');
      ack(fail('INTERNAL', 'Could not forget pairing'));
    }
  });
}

/** On leave/disconnect: whoever was pairing with `peerId` gets `left`. */
export function dropPairings(io: AppServer, peerId: PeerId): void {
  for (const other of pairingService.dropPinsOf(peerId)) {
    notifyFailed(io, other, peerId, 'left');
  }
}

/** On disconnect: the socket id is never reused, so its count can go. */
export function forgetPinRequests(peerId: PeerId): void {
  pinRequests.forget(peerId);
}

/** Run on an interval: both sides of an expired PIN are told. */
export function sweepExpiredPins(io: AppServer): void {
  for (const { from, to } of pairingService.purgeExpiredPins()) {
    notifyFailed(io, from, to, 'expired');
    notifyFailed(io, to, from, 'expired');
  }
}

/** Tells `to` that pairing with `peer` ended. */
function notifyFailed(
  io: AppServer,
  to: PeerId,
  peer: PeerId,
  reason: PairingFailedPayload['reason'],
): void {
  io.to(to).emit(EVENTS.pairing.failed, { peer, reason });
}
