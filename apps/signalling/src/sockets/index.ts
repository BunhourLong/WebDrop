/**
 * socket.io wiring: create the typed server, set up per-connection state, and
 * register each handler group. All actual behaviour lives in the handlers and,
 * below them, the services.
 */
import { randomUUID } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import type { AppServer, AppSocket } from './types.js';
import {
  handleRoomDisconnect,
  registerRoomHandlers,
} from './handlers/room.handlers.js';
import { registerPairingHandlers } from './handlers/pairing.handlers.js';
import { registerSignalingHandlers } from './handlers/signaling.handlers.js';

export type { AppServer, AppSocket } from './types.js';

export function createSocketServer(httpServer: HttpServer): AppServer {
  const io: AppServer = new Server(httpServer, {
    cors: {
      origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : false,
      credentials: true,
    },
  });

  io.on('connection', (socket: AppSocket) => {
    // Per-connection state, typed by SocketData in @shared.
    socket.data.peerId = randomUUID();
    socket.data.roomId = null;
    socket.data.displayName = '';
    socket.data.platform = 'web';

    logger.debug({ peerId: socket.data.peerId }, 'peer connected');

    registerRoomHandlers(io, socket);
    registerPairingHandlers(io, socket);
    registerSignalingHandlers(io, socket);

    socket.on('disconnect', (reason) => {
      logger.debug({ peerId: socket.data.peerId, reason }, 'peer disconnected');
      handleRoomDisconnect(io, socket);
    });
  });

  return io;
}
