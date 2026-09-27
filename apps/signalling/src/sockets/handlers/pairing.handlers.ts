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

    if (!roomService.isPeerInRoom(input.roomId, socket.data.peerId)) {
      ack(fail('NOT_IN_ROOM', 'Only a room member can issue a PIN'));
      return;
    }

    try {
      const issued = pairingService.issuePin(input.roomId);
      socket.emit(EVENTS.pairing.pinIssued, issued);
      ack(ok(issued));
    } catch (error) {
      logger.error({ err: error }, 'pairing:create-pin failed');
      ack(fail('INTERNAL', 'Could not issue PIN'));
    }
  });

  socket.on(EVENTS.pairing.redeemPin, (payload, ack) => {
    const input = parsePayload(redeemPinPayloadSchema, payload, ack);
    if (!input) return;

    try {
      // Single use: redeem consumes the PIN.
      const result = pairingService.redeemPin(input.pin);

      if (!result.ok) {
        ack(
          fail(
            result.reason,
            result.reason === 'PIN_EXPIRED'
              ? 'That PIN has expired'
              : 'That PIN is not valid',
          ),
        );
        return;
      }

      const joined = roomService.joinRoom({
        roomId: result.roomId,
        peerId: socket.data.peerId,
        displayName: input.displayName,
        platform: input.platform,
      });

      socket.data.roomId = joined.room.roomId;
      void socket.join(joined.room.roomId);

      socket.to(joined.room.roomId).emit(EVENTS.room.peerJoined, {
        roomId: joined.room.roomId,
        peer: joined.self,
      });

      ack(ok(joined));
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
