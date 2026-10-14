/**
 * WebRTC signalling relay: offer / answer / ICE.
 *
 * The server never inspects or rewrites SDP — it only checks that both peers
 * are in the room, then forwards the payload to the addressed peer.
 */
import {
  EVENTS,
  answerPayloadSchema,
  icePayloadSchema,
  offerPayloadSchema,
} from '@shared/events';
import type { AckFn } from '@shared/events';
import type { AppServer, AppSocket } from '../types.js';
import * as roomService from '../../services/room.service.js';
import { logger } from '../../utils/logger.js';
import { fail, ok, parsePayload } from '../../utils/socket.utils.js';

export function registerSignalingHandlers(
  io: AppServer,
  socket: AppSocket,
): void {
  socket.on(EVENTS.signal.offer, (payload, ack) => {
    const input = parsePayload(offerPayloadSchema, payload, ack);
    if (!input) return;

    if (!canRelay(input.roomId, socket.data.peerId, input.to, ack)) return;

    io.to(input.to).emit(EVENTS.signal.offer, {
      roomId: input.roomId,
      from: socket.data.peerId,
      description: input.description,
      ...(input.offer && { offer: input.offer }),
    });
    ack(ok(null));
  });

  socket.on(EVENTS.signal.answer, (payload, ack) => {
    const input = parsePayload(answerPayloadSchema, payload, ack);
    if (!input) return;

    if (!canRelay(input.roomId, socket.data.peerId, input.to, ack)) return;

    io.to(input.to).emit(EVENTS.signal.answer, {
      roomId: input.roomId,
      from: socket.data.peerId,
      description: input.description,
    });
    ack(ok(null));
  });

  socket.on(EVENTS.signal.ice, (payload, ack) => {
    const input = parsePayload(icePayloadSchema, payload, ack);
    if (!input) return;

    if (!canRelay(input.roomId, socket.data.peerId, input.to, ack)) return;

    io.to(input.to).emit(EVENTS.signal.ice, {
      roomId: input.roomId,
      from: socket.data.peerId,
      candidate: input.candidate,
    });
    ack(ok(null));
  });
}

/** Both sender and recipient must be members of the room. */
function canRelay(
  roomId: string,
  from: string,
  to: string,
  ack: AckFn<null>,
): boolean {
  try {
    if (!roomService.isPeerInRoom(roomId, from)) {
      ack(fail('NOT_IN_ROOM', 'You are not a member of that room'));
      return false;
    }
    if (!roomService.isPeerInRoom(roomId, to)) {
      ack(fail('PEER_NOT_FOUND', 'That peer is not in the room'));
      return false;
    }
    return true;
  } catch (error) {
    logger.error({ err: error }, 'relay authorisation failed');
    ack(fail('INTERNAL', 'Could not relay signal'));
    return false;
  }
}
