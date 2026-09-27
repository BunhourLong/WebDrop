/**
 * Room events. This layer only touches socket/io: validate the payload with the
 * shared zod schema, call room.service, emit. No room logic lives here.
 */
import {
  EVENTS,
  createRoomPayloadSchema,
  joinRoomPayloadSchema,
  leaveRoomPayloadSchema,
} from '@shared/events';
import type { AppServer, AppSocket } from '../types.js';
import * as roomService from '../../services/room.service.js';
import { logger } from '../../utils/logger.js';
import { fail, ok, parsePayload } from '../../utils/socket.utils.js';

export function registerRoomHandlers(io: AppServer, socket: AppSocket): void {
  socket.on(EVENTS.room.create, (payload, ack) => {
    const input = parsePayload(createRoomPayloadSchema, payload, ack);
    if (!input) return;

    try {
      const result = roomService.createRoom({
        peerId: socket.data.peerId,
        displayName: input.displayName,
        platform: input.platform,
      });

      socket.data.roomId = result.room.roomId;
      void socket.join(result.room.roomId);
      ack(ok(result));
    } catch (error) {
      if (error instanceof roomService.RoomError) {
        return ack(fail(error.code, error.message));
      }
      logger.error({ err: error }, 'room:create failed');
      ack(fail('INTERNAL', 'Could not create room'));
    }
  });

  socket.on(EVENTS.room.join, (payload, ack) => {
    const input = parsePayload(joinRoomPayloadSchema, payload, ack);
    if (!input) return;

    try {
      const result = roomService.joinRoom({
        roomId: input.roomId,
        peerId: socket.data.peerId,
        displayName: input.displayName,
        platform: input.platform,
      });

      socket.data.roomId = result.room.roomId;
      void socket.join(result.room.roomId);

      // Tell everyone already in the room about the newcomer.
      socket.to(result.room.roomId).emit(EVENTS.room.peerJoined, {
        roomId: result.room.roomId,
        peer: result.self,
      });

      ack(ok(result));
    } catch (error) {
      if (error instanceof roomService.RoomError) {
        return ack(fail(error.code, error.message));
      }
      logger.error({ err: error }, 'room:join failed');
      ack(fail('INTERNAL', 'Could not join room'));
    }
  });

  socket.on(EVENTS.room.leave, (payload, ack) => {
    const input = parsePayload(leaveRoomPayloadSchema, payload, ack);
    if (!input) return;

    try {
      roomService.leaveRoom(input.roomId, socket.data.peerId);
      void socket.leave(input.roomId);
      socket.data.roomId = null;

      io.to(input.roomId).emit(EVENTS.room.peerLeft, {
        roomId: input.roomId,
        peerId: socket.data.peerId,
      });

      ack(ok(null));
    } catch (error) {
      if (error instanceof roomService.RoomError) {
        return ack(fail(error.code, error.message));
      }
      logger.error({ err: error }, 'room:leave failed');
      ack(fail('INTERNAL', 'Could not leave room'));
    }
  });
}

/** Called from the connection handler on disconnect. */
export function handleRoomDisconnect(io: AppServer, socket: AppSocket): void {
  try {
    const roomId = roomService.removePeerEverywhere(socket.data.peerId);
    if (!roomId) return;

    io.to(roomId).emit(EVENTS.room.peerLeft, {
      roomId,
      peerId: socket.data.peerId,
    });
  } catch (error) {
    logger.error({ err: error }, 'room disconnect cleanup failed');
  }
}
