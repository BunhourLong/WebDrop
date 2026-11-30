/**
 * socket.io-client wrapper, shared by apps/app and apps/web. The only client
 * module that imports socket.io.
 *
 * The event names and payload types come from @webdrop/shared — the module
 * the server's handlers import — so a contract change breaks both sides at
 * compile time instead of at runtime.
 *
 * Every call resolves with the ack's data, or rejects with a SignallingError
 * carrying the server's error code. Server pushes (`room:peers`, `signal:*`)
 * are read with `client.socket.on(...)`.
 */
import { io, type Socket } from 'socket.io-client';
import { EVENTS, turnCredentialsPayloadSchema } from '@webdrop/shared';
import type {
  Ack,
  AnswerPayload,
  CancelPairingPayload,
  ClientToServerEvents,
  CreatePinPayload,
  ForgetPairingPayload,
  IceServerConfig,
  IcePayload,
  JoinRoomPayload,
  OfferPayload,
  PinIssuedPayload,
  RedeemPinPayload,
  RoomJoinedPayload,
  ServerToClientEvents,
  SocketErrorCode,
} from '@webdrop/shared';

export type SignallingSocket = Socket<
  ServerToClientEvents,
  ClientToServerEvents
>;

export interface SignallingClientOptions {
  url: string;
  autoConnect?: boolean;
}

export interface SignallingClient {
  socket: SignallingSocket;
  connect(): void;
  disconnect(): void;

  /** The server picks the room from the network; re-sent on reconnect. */
  joinRoom(payload: JoinRoomPayload): Promise<RoomJoinedPayload>;
  leaveRoom(): Promise<void>;
  rename(label: string): Promise<void>;

  createPin(payload: CreatePinPayload): Promise<PinIssuedPayload>;
  redeemPin(payload: RedeemPinPayload): Promise<void>;
  /** Either side: cancels or declines; the other gets `pairing:failed`. */
  cancelPairing(payload: CancelPairingPayload): Promise<void>;
  /** UC-9: tells `peer` we removed it; it gets `pairing:forgotten`. */
  forgetPairing(payload: ForgetPairingPayload): Promise<void>;

  sendOffer(payload: OfferPayload): Promise<void>;
  sendAnswer(payload: AnswerPayload): Promise<void>;
  sendIceCandidate(payload: IcePayload): Promise<void>;
  getTurnIceServers(): Promise<IceServerConfig[]>;
}

/** An `ok: false` ack from the server. */
export class SignallingError extends Error {
  constructor(
    readonly code: SocketErrorCode,
    message: string,
    /** On `PIN_INVALID`: tries left for this PIN. */
    readonly attemptsLeft?: number,
  ) {
    super(message);
  }
}

/** Emits are buffered while offline; don't let a call hang forever. */
const ACK_TIMEOUT_MS = 10_000;
export const TURN_TIMEOUT_MS = 3_000;
const TURN_REFRESH_EARLY_MS = 15_000;
/** DEVICE_IN_USE retries: 6 x 1 s outlasts the server's ~4 s ping timeout. */
export const JOIN_RETRY_MS = 1_000;
export const JOIN_RETRIES = 6;

type Event = Exclude<
  keyof ClientToServerEvents,
  typeof EVENTS.turn.credentials
>;
type AckData<E extends Event> = Parameters<
  Parameters<ClientToServerEvents[E]>[1]
>[0] extends Ack<infer T>
  ? T
  : never;

export function createSignallingClient(
  options: SignallingClientOptions,
): SignallingClient {
  const socket: SignallingSocket = io(options.url, {
    autoConnect: options.autoConnect ?? true,
  });

  /** The last join, re-sent on every (re)connect: a new socket is a new peer. */
  let joined: JoinRoomPayload | null = null;
  /** Set by disconnect(): stops join retries. */
  let closed = false;
  let turnCache:
    | {
        socketId: string;
        iceServers: IceServerConfig[];
        refreshAt: number;
      }
    | undefined;
  let turnRequest:
    | { socketId: string; result: Promise<IceServerConfig[]> }
    | undefined;

  function getTurnIceServers(): Promise<IceServerConfig[]> {
    const socketId = socket.id;
    if (!socketId) return Promise.resolve([]);
    if (turnCache?.socketId === socketId && turnCache.refreshAt > Date.now()) {
      return Promise.resolve(turnCache.iceServers);
    }
    if (turnRequest?.socketId === socketId) return turnRequest.result;

    const result = socket
      .timeout(TURN_TIMEOUT_MS)
      .emitWithAck(EVENTS.turn.credentials)
      .then(ack => {
        if (!ack.ok || socket.id !== socketId) return [];
        const data = turnCredentialsPayloadSchema.safeParse(ack.data);
        if (!data.success || data.data.expiresAt <= Date.now()) return [];
        const { iceServers, expiresAt } = data.data;
        turnCache = {
          socketId,
          iceServers,
          refreshAt: expiresAt - TURN_REFRESH_EARLY_MS,
        };
        return iceServers;
      })
      .catch(() => [])
      .finally(() => {
        if (turnRequest?.result === result) turnRequest = undefined;
      });
    turnRequest = { socketId, result };
    return result;
  }

  async function request<E extends Event>(
    event: E,
    payload: Parameters<ClientToServerEvents[E]>[0],
  ): Promise<AckData<E>> {
    // socket.io's types can't resolve a generic event; the signature above
    // keeps callers checked against the contract.
    const result: Ack<AckData<E>> = await (socket as Socket)
      .timeout(ACK_TIMEOUT_MS)
      .emitWithAck(event, payload);
    if (!result.ok) {
      const { code, message, attemptsLeft } = result.error;
      throw new SignallingError(code, message, attemptsLeft);
    }
    return result.data;
  }

  /**
   * Joins, retrying while the server says this device is already in the room:
   * after a network drop, our old socket stays listed until its ping times
   * out (~4 s). Stops once the client has left or disconnected.
   */
  async function join(payload: JoinRoomPayload): Promise<RoomJoinedPayload> {
    for (let retries = 0; ; retries++) {
      try {
        return await request('room:join', payload);
      } catch (error) {
        const inUse =
          error instanceof SignallingError && error.code === 'DEVICE_IN_USE';
        if (!inUse || retries >= JOIN_RETRIES || !joined || closed) throw error;
        await new Promise<void>(resolve =>
          setTimeout(() => resolve(), JOIN_RETRY_MS),
        );
      }
    }
  }

  // A join made while offline is flushed right before this fires, so it may
  // be sent twice; the server treats a repeat join as a no-op.
  socket.on('connect', () => {
    if (!joined) return;
    join(joined).catch(error =>
      console.warn('signalling: rejoin failed', error),
    );
  });

  return {
    socket,
    getTurnIceServers,
    connect() {
      closed = false;
      socket.connect();
    },
    disconnect() {
      closed = true;
      socket.disconnect();
    },

    joinRoom(payload) {
      joined = payload;
      return join(payload);
    },
    async leaveRoom() {
      joined = null;
      await request('room:leave', {});
    },
    async rename(label) {
      await request('room:rename', { label });
      if (joined) joined = { ...joined, label };
    },

    createPin: payload => request('pairing:create-pin', payload),
    async redeemPin(payload) {
      await request('pairing:redeem-pin', payload);
    },
    async cancelPairing(payload) {
      await request('pairing:cancel', payload);
    },
    async forgetPairing(payload) {
      await request('pairing:forget', payload);
    },

    async sendOffer(payload) {
      await request('signal:offer', payload);
    },
    async sendAnswer(payload) {
      await request('signal:answer', payload);
    },
    async sendIceCandidate(payload) {
      await request('signal:ice-candidate', payload);
    },
  };
}
