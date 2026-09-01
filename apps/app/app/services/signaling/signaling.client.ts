/**
 * socket.io-client wrapper.
 *
 * The event names and payload types come from @shared — the same module the
 * server's handlers import — so a contract change breaks both sides at compile
 * time instead of at runtime.
 *
 * Stub: signatures are final, bodies are not implemented.
 */
import type {
  AnswerPayload,
  ClientToServerEvents,
  CreatePinPayload,
  CreateRoomPayload,
  IcePayload,
  JoinRoomPayload,
  OfferPayload,
  PinIssuedPayload,
  RedeemPinPayload,
  RoomJoinedPayload,
  ServerToClientEvents,
} from '@shared/events';

/**
 * Structural type for the socket.io-client Socket, so this file compiles
 * before the dependency is added.
 *
 * Stub — install with:
 *   npm i -w @webdrop/app socket.io-client
 * then swap this interface for:
 *   import { io, type Socket } from 'socket.io-client';
 *   type SignallingSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
 */
export interface SignallingSocket {
  connected: boolean;
  connect(): void;
  disconnect(): void;
  emit<E extends keyof ClientToServerEvents>(
    event: E,
    ...args: Parameters<ClientToServerEvents[E]>
  ): void;
  on<E extends keyof ServerToClientEvents>(
    event: E,
    listener: ServerToClientEvents[E],
  ): void;
  off<E extends keyof ServerToClientEvents>(
    event: E,
    listener?: ServerToClientEvents[E],
  ): void;
}

export interface SignallingClientOptions {
  url: string;
  autoConnect?: boolean;
}

export interface SignallingClient {
  socket: SignallingSocket | null;
  connect(): void;
  disconnect(): void;

  createRoom(payload: CreateRoomPayload): Promise<RoomJoinedPayload>;
  joinRoom(payload: JoinRoomPayload): Promise<RoomJoinedPayload>;
  leaveRoom(roomId: string): Promise<void>;

  createPin(payload: CreatePinPayload): Promise<PinIssuedPayload>;
  redeemPin(payload: RedeemPinPayload): Promise<RoomJoinedPayload>;

  sendOffer(payload: OfferPayload): Promise<void>;
  sendAnswer(payload: AnswerPayload): Promise<void>;
  sendIceCandidate(payload: IcePayload): Promise<void>;
}

export function createSignallingClient(
  _options: SignallingClientOptions,
): SignallingClient {
  throw new Error('signaling.client: not implemented');
}
