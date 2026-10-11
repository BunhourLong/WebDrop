/**
 * PIN pairing events. Socket/io only — the PIN logic lives in pairing.service.
 */
import {
  EVENTS,
  createPinPayloadSchema,
  redeemPinPayloadSchema,
} from '@shared/events';
import type { AppServer, AppSocket } from '../types.js';
import * as pairingService from '../../services/pairing.service.js';
import * as roomService from '../../services/room.service.js';
import { logger } from '../../utils/logger.js';
import { fail, ok, parsePayload } from '../../utils/socket.utils.js';

export function registerPairingHandlers(io: AppServer, socket: AppSocket): void {
  socket.on(EVENTS.pairing.createPin, (payload, ack) => {
    const input = parsePayload(createPinPayloadSchema, payload, ack);
    if (!input) return;

    try {
      // The PIN goes to the sender only; the target is notified in 2.3.
      ack(ok(pairingService.issuePin(socket.data.peerId, input.to)));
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

    try {
      // Single use: redeem consumes the PIN.
      const result = pairingService.redeemPin(
        input.from,
        socket.data.peerId,
        input.pin,
      );

      if (!result.ok) {
        ack(
          result.reason === 'PIN_EXPIRED'
            ? fail(result.reason, 'That PIN has expired')
            : fail(result.reason, 'That PIN is not valid', {
                attemptsLeft: result.attemptsLeft,
              }),
        );
        return;
      }

      // Both sides get pairing:paired in 2.3.
      ack(ok(null));
    } catch (error) {
      if (error instanceof roomService.RoomError) {
        return ack(fail(error.code, error.message));
      }
      logger.error({ err: error }, 'pairing:redeem-pin failed');
      ack(fail('INTERNAL', 'Could not redeem PIN'));
    }
  });

  void io;
}
