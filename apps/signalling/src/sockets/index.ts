/**
 * socket.io wiring: create the typed server, set up per-connection state, and
 * register each handler group. All actual behaviour lives in the handlers and,
 * below them, the services.
 */
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import type { AppServer, AppSocket } from './types.js';
import {
  handleRoomDisconnect,
  registerRoomHandlers,
} from './handlers/room.handlers.js';
import {
  dropPairings,
  forgetPinRequests,
  registerPairingHandlers,
  sweepExpiredPins,
} from './handlers/pairing.handlers.js';
import { registerSignalingHandlers } from './handlers/signaling.handlers.js';
import {
  forgetTurnRequests,
  registerTurnHandlers,
} from './handlers/turn.handlers.js';

export type { AppServer, AppSocket } from './types.js';

export function createSocketServer(httpServer: HttpServer): AppServer {
  const io: AppServer = new Server(httpServer, {
    cors: {
      origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : false,
      credentials: true,
    },
    // A dead socket is dropped within ~4 s (REQ-21: 5 s); defaults take ~45 s.
    pingInterval: 2000,
    pingTimeout: 2000,
  });

  setInterval(() => sweepExpiredPins(io), 10_000).unref();

  io.on('connection', (socket: AppSocket) => {
    // Per-connection state, typed by SocketData in @shared. peerId is the
    // socket id: every socket auto-joins a room named after it, so the relay's
    // io.to(peerId) reaches exactly this socket.
    socket.data.peerId = socket.id;

    logger.debug({ peerId: socket.data.peerId }, 'peer connected');

    registerRoomHandlers(io, socket);
    registerPairingHandlers(io, socket);
    registerSignalingHandlers(io, socket);
    registerTurnHandlers(socket);

    socket.on('disconnect', (reason) => {
      logger.debug({ peerId: socket.data.peerId, reason }, 'peer disconnected');
      dropPairings(io, socket.data.peerId);
      forgetPinRequests(socket.data.peerId);
      forgetTurnRequests(socket.data.peerId);
      handleRoomDisconnect(io, socket);
    });
  });

  return io;
}
