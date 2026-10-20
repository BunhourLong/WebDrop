/**
 * Room events. This layer only touches socket/io: validate the payload with the
 * shared zod schema, call room.service, emit. No room logic lives here.
 */
import {
  EVENTS,
  joinRoomPayloadSchema,
  leaveRoomPayloadSchema,
  renamePayloadSchema,
} from '@shared/events';
import type { RoomId } from '@shared/events';
import type { AppServer, AppSocket } from '../types.js';
import * as roomService from '../../services/room.service.js';
import { dropPairings } from './pairing.handlers.js';
import { logger } from '../../utils/logger.js';
import { fail, ok, parsePayload } from '../../utils/socket.utils.js';

export function registerRoomHandlers(io: AppServer, socket: AppSocket): void {
  socket.on(EVENTS.room.join, (payload, ack) => {
    const input = parsePayload(joinRoomPayloadSchema, payload, ack);
    if (!input) return;

    try {
      const result = roomService.joinRoom({
        roomKey: roomService.networkKey(
          socket.handshake.address,
          socket.handshake.headers,
          { connection: socket.id },
        ),
        peerId: socket.data.peerId,
        deviceUuid: input.deviceUuid,
        label: input.label,
        platform: input.platform,
        clientKind: input.clientKind,
      });

      void socket.join(result.roomKey);
      ack(ok(result));
      pushPeers(io, result.roomKey);
    } catch (error) {
      if (error instanceof roomService.RoomError) {
        return ack(fail(error.code, error.message));
      }
      logger.error({ err: error }, 'room:join failed');
      ack(fail('INTERNAL', 'Could not join room'));
    }
  });

  socket.on(EVENTS.room.leave, (payload, ack) => {
    if (!parsePayload(leaveRoomPayloadSchema, payload, ack)) return;

    try {
      const roomKey = roomService.leaveRoom(socket.data.peerId);
      void socket.leave(roomKey);
      dropPairings(io, socket.data.peerId);
      ack(ok(null));
      pushPeers(io, roomKey);
    } catch (error) {
      if (error instanceof roomService.RoomError) {
        return ack(fail(error.code, error.message));
      }
      logger.error({ err: error }, 'room:leave failed');
      ack(fail('INTERNAL', 'Could not leave room'));
    }
  });

  socket.on(EVENTS.room.rename, (payload, ack) => {
    const input = parsePayload(renamePayloadSchema, payload, ack);
    if (!input) return;

    try {
      const roomKey = roomService.renamePeer(socket.data.peerId, input.label);
      ack(ok(null));
      pushPeers(io, roomKey);
    } catch (error) {
      if (error instanceof roomService.RoomError) {
        return ack(fail(error.code, error.message));
      }
      logger.error({ err: error }, 'room:rename failed');
      ack(fail('INTERNAL', 'Could not rename'));
    }
  });
}

/** Called from the connection handler on disconnect. */
export function handleRoomDisconnect(io: AppServer, socket: AppSocket): void {
  try {
    const roomKey = roomService.removePeerEverywhere(socket.data.peerId);
    if (roomKey) pushPeers(io, roomKey);
  } catch (error) {
    logger.error({ err: error }, 'room disconnect cleanup failed');
  }
}

/** CO-1: everyone in the room gets the full list after any change. */
function pushPeers(io: AppServer, roomKey: RoomId): void {
  const state = roomService.getRoomState(roomKey);
  if (state) io.to(roomKey).emit(EVENTS.room.peers, state);
}
