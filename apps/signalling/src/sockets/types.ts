/**
 * The typed socket.io Server/Socket for this app.
 *
 * The four generics come straight from @shared — the same interfaces the
 * client imports — so an event added on one side fails to compile on the other
 * until both agree. Kept in its own module so handlers can import these types
 * without a cycle through sockets/index.ts.
 */
import type { Server, Socket } from 'socket.io';
import type {
  ClientToServerEvents,
  InterServerEvents,
  ServerToClientEvents,
  SocketData,
} from '@shared/events';

export type AppServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

export type AppSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;
