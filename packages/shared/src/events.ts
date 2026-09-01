/**
 * The socket contract — the single source of truth for every message that
 * crosses the wire between apps/app and apps/signalling.
 *
 * Both sides import from here:
 *   - apps/app        -> app/services/signaling/signaling.client.ts
 *   - apps/signalling -> src/sockets/handlers/*.handlers.ts
 *
 * Every payload has a zod schema. Handlers validate with the schema; the
 * inferred type is what the rest of the code sees. Adding an event means
 * adding a schema here first.
 */
import { z } from 'zod';

/* -------------------------------------------------------------------------- */
/* Primitives                                                                  */
/* -------------------------------------------------------------------------- */

export const roomIdSchema = z.string().min(1).max(64);
export const peerIdSchema = z.string().min(1).max(64);
/** 6-digit pairing PIN, generated server-side with node:crypto. */
export const pinSchema = z.string().regex(/^\d{6}$/, 'PIN must be 6 digits');
export const platformSchema = z.enum(['android', 'web']);
export const displayNameSchema = z.string().min(1).max(64);

export const peerSchema = z.object({
  id: peerIdSchema,
  displayName: displayNameSchema,
  platform: platformSchema,
});

export const roomStateSchema = z.object({
  roomId: roomIdSchema,
  peers: z.array(peerSchema),
});

/** Shape of an RTCIceCandidateInit, kept transport-agnostic. */
export const iceCandidateSchema = z.object({
  candidate: z.string(),
  sdpMid: z.string().nullable().optional(),
  sdpMLineIndex: z.number().int().nullable().optional(),
  usernameFragment: z.string().nullable().optional(),
});

/** Shape of an RTCSessionDescriptionInit. */
export const sessionDescriptionSchema = z.object({
  type: z.enum(['offer', 'answer', 'pranswer', 'rollback']),
  sdp: z.string(),
});

export type RoomId = z.infer<typeof roomIdSchema>;
export type PeerId = z.infer<typeof peerIdSchema>;
export type Pin = z.infer<typeof pinSchema>;
export type Platform = z.infer<typeof platformSchema>;
export type Peer = z.infer<typeof peerSchema>;
export type RoomState = z.infer<typeof roomStateSchema>;
export type IceCandidate = z.infer<typeof iceCandidateSchema>;
export type SessionDescription = z.infer<typeof sessionDescriptionSchema>;

/* -------------------------------------------------------------------------- */
/* Errors + acknowledgements                                                   */
/* -------------------------------------------------------------------------- */

export const SOCKET_ERROR_CODES = [
  'BAD_REQUEST',
  'ROOM_NOT_FOUND',
  'ROOM_FULL',
  'PIN_INVALID',
  'PIN_EXPIRED',
  'PEER_NOT_FOUND',
  'NOT_IN_ROOM',
  'INTERNAL',
] as const;

export const socketErrorCodeSchema = z.enum(SOCKET_ERROR_CODES);
export const socketErrorSchema = z.object({
  code: socketErrorCodeSchema,
  message: z.string(),
});

export type SocketErrorCode = z.infer<typeof socketErrorCodeSchema>;
export type SocketError = z.infer<typeof socketErrorSchema>;

/** Every ack-style event resolves to one of these. */
export type Ack<T> = { ok: true; data: T } | { ok: false; error: SocketError };
export type AckFn<T> = (result: Ack<T>) => void;

/* -------------------------------------------------------------------------- */
/* Client -> Server payloads                                                   */
/* -------------------------------------------------------------------------- */

export const createRoomPayloadSchema = z.object({
  displayName: displayNameSchema,
  platform: platformSchema,
});

export const joinRoomPayloadSchema = z.object({
  roomId: roomIdSchema,
  displayName: displayNameSchema,
  platform: platformSchema,
});

export const leaveRoomPayloadSchema = z.object({
  roomId: roomIdSchema,
});

export const createPinPayloadSchema = z.object({
  roomId: roomIdSchema,
});

export const redeemPinPayloadSchema = z.object({
  pin: pinSchema,
  displayName: displayNameSchema,
  platform: platformSchema,
});

/** Relayed verbatim to `to`; the server never inspects the SDP. */
export const offerPayloadSchema = z.object({
  roomId: roomIdSchema,
  to: peerIdSchema,
  description: sessionDescriptionSchema,
});

export const answerPayloadSchema = z.object({
  roomId: roomIdSchema,
  to: peerIdSchema,
  description: sessionDescriptionSchema,
});

export const icePayloadSchema = z.object({
  roomId: roomIdSchema,
  to: peerIdSchema,
  candidate: iceCandidateSchema,
});

export type CreateRoomPayload = z.infer<typeof createRoomPayloadSchema>;
export type JoinRoomPayload = z.infer<typeof joinRoomPayloadSchema>;
export type LeaveRoomPayload = z.infer<typeof leaveRoomPayloadSchema>;
export type CreatePinPayload = z.infer<typeof createPinPayloadSchema>;
export type RedeemPinPayload = z.infer<typeof redeemPinPayloadSchema>;
export type OfferPayload = z.infer<typeof offerPayloadSchema>;
export type AnswerPayload = z.infer<typeof answerPayloadSchema>;
export type IcePayload = z.infer<typeof icePayloadSchema>;

/* -------------------------------------------------------------------------- */
/* Server -> Client payloads                                                   */
/* -------------------------------------------------------------------------- */

export const roomJoinedPayloadSchema = z.object({
  room: roomStateSchema,
  self: peerSchema,
});

export const pinIssuedPayloadSchema = z.object({
  pin: pinSchema,
  roomId: roomIdSchema,
  expiresAt: z.number().int(),
});

export const peerJoinedPayloadSchema = z.object({
  roomId: roomIdSchema,
  peer: peerSchema,
});

export const peerLeftPayloadSchema = z.object({
  roomId: roomIdSchema,
  peerId: peerIdSchema,
});

/** Same shape as the outbound relay, but addressed by `from`. */
export const incomingOfferPayloadSchema = z.object({
  roomId: roomIdSchema,
  from: peerIdSchema,
  description: sessionDescriptionSchema,
});

export const incomingAnswerPayloadSchema = z.object({
  roomId: roomIdSchema,
  from: peerIdSchema,
  description: sessionDescriptionSchema,
});

export const incomingIcePayloadSchema = z.object({
  roomId: roomIdSchema,
  from: peerIdSchema,
  candidate: iceCandidateSchema,
});

export type RoomJoinedPayload = z.infer<typeof roomJoinedPayloadSchema>;
export type PinIssuedPayload = z.infer<typeof pinIssuedPayloadSchema>;
export type PeerJoinedPayload = z.infer<typeof peerJoinedPayloadSchema>;
export type PeerLeftPayload = z.infer<typeof peerLeftPayloadSchema>;
export type IncomingOfferPayload = z.infer<typeof incomingOfferPayloadSchema>;
export type IncomingAnswerPayload = z.infer<typeof incomingAnswerPayloadSchema>;
export type IncomingIcePayload = z.infer<typeof incomingIcePayloadSchema>;

/* -------------------------------------------------------------------------- */
/* Event names                                                                 */
/* -------------------------------------------------------------------------- */

export const EVENTS = {
  room: {
    create: 'room:create',
    join: 'room:join',
    leave: 'room:leave',
    joined: 'room:joined',
    peerJoined: 'room:peer-joined',
    peerLeft: 'room:peer-left',
  },
  pairing: {
    createPin: 'pairing:create-pin',
    redeemPin: 'pairing:redeem-pin',
    pinIssued: 'pairing:pin-issued',
    pinExpired: 'pairing:pin-expired',
  },
  signal: {
    offer: 'signal:offer',
    answer: 'signal:answer',
    ice: 'signal:ice-candidate',
  },
  error: 'error',
} as const;

/* -------------------------------------------------------------------------- */
/* Socket.IO typed interfaces                                                  */
/* -------------------------------------------------------------------------- */

export interface ClientToServerEvents {
  'room:create': (payload: CreateRoomPayload, ack: AckFn<RoomJoinedPayload>) => void;
  'room:join': (payload: JoinRoomPayload, ack: AckFn<RoomJoinedPayload>) => void;
  'room:leave': (payload: LeaveRoomPayload, ack: AckFn<null>) => void;

  'pairing:create-pin': (payload: CreatePinPayload, ack: AckFn<PinIssuedPayload>) => void;
  'pairing:redeem-pin': (payload: RedeemPinPayload, ack: AckFn<RoomJoinedPayload>) => void;

  'signal:offer': (payload: OfferPayload, ack: AckFn<null>) => void;
  'signal:answer': (payload: AnswerPayload, ack: AckFn<null>) => void;
  'signal:ice-candidate': (payload: IcePayload, ack: AckFn<null>) => void;
}

export interface ServerToClientEvents {
  'room:joined': (payload: RoomJoinedPayload) => void;
  'room:peer-joined': (payload: PeerJoinedPayload) => void;
  'room:peer-left': (payload: PeerLeftPayload) => void;

  'pairing:pin-issued': (payload: PinIssuedPayload) => void;
  'pairing:pin-expired': (payload: Pick<PinIssuedPayload, 'pin' | 'roomId'>) => void;

  'signal:offer': (payload: IncomingOfferPayload) => void;
  'signal:answer': (payload: IncomingAnswerPayload) => void;
  'signal:ice-candidate': (payload: IncomingIcePayload) => void;

  error: (payload: SocketError) => void;
}

/** Reserved for a future multi-node adapter; empty on purpose today. */
export interface InterServerEvents {
  ping: () => void;
}

/** Per-connection state the server hangs off `socket.data`. */
export interface SocketData {
  peerId: PeerId;
  roomId: RoomId | null;
  displayName: string;
  platform: Platform;
}
