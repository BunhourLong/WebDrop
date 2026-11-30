/**
 * The socket contract — the single source of truth for every message that
 * crosses the wire between the clients (apps/app, apps/web) and
 * apps/signalling.
 *
 * Both sides import from here:
 *   - clients         -> packages/client/src/signaling.client.ts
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

/** Bump when the contract changes; room:join rejects any other version. */
export const SCHEMA_VERSION = 2;

/** Server-derived hash of the client's network — never the raw IP. */
export const roomIdSchema = z.string().min(1).max(64);
/** The socket id — the relay address. */
export const peerIdSchema = z.string().min(1).max(64);
/** 4-digit pairing PIN, generated server-side with node:crypto. */
export const pinSchema = z.string().regex(/^\d{4}$/, 'PIN must be 4 digits');
/** The OS, which picks the icon. */
export const platformSchema = z.enum([
  'android',
  'ios',
  'windows',
  'macos',
  'linux',
]);
export const labelSchema = z.string().trim().min(1).max(40);
/** Browser name or "Android app", shown under the label. */
export const clientKindSchema = z.string().trim().min(1).max(40);

export const peerSchema = z.object({
  id: peerIdSchema,
  /** Persistent device id for the trusted-pair cache; never shown to users. */
  deviceUuid: z.string().uuid(),
  label: labelSchema,
  platform: platformSchema,
  clientKind: clientKindSchema,
  joinedAt: z.number().int(),
});

export const roomStateSchema = z.object({
  roomKey: roomIdSchema,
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

/**
 * What the sender offers (CO-4), sent with the SDP on `signal:offer`. The
 * server only checks the shape; accept = a normal answer, decline = an answer
 * with `type: 'rollback'`. File hashes travel in the data channel's final
 * `done` frame (D6: hashed while streaming), not here.
 */
export const transferOfferSchema = z
  .object({
    offerId: z.string().uuid(),
    files: z
      .array(
        z.object({
          fileId: z.string().uuid(),
          name: z.string().min(1).max(255),
          size: z.number().int().nonnegative(),
          mime: z.string().max(255),
        }),
      )
      .min(1),
    totalBytes: z.number().int().nonnegative(),
    expiresAt: z.number().int(),
  })
  .refine(
    (o) => o.totalBytes === o.files.reduce((sum, f) => sum + f.size, 0),
    { message: 'totalBytes must be the sum of the file sizes' },
  );

/**
 * One RTCIceServer entry, passed to RTCPeerConnection as-is. TURN entries
 * carry short-lived Cloudflare TURN credentials from `turn:credentials`.
 */
export const iceServerConfigSchema = z.object({
  urls: z.union([z.string(), z.array(z.string())]),
  username: z.string().optional(),
  credential: z.string().optional(),
});

export type RoomId = z.infer<typeof roomIdSchema>;
export type PeerId = z.infer<typeof peerIdSchema>;
export type Pin = z.infer<typeof pinSchema>;
export type Platform = z.infer<typeof platformSchema>;
export type Peer = z.infer<typeof peerSchema>;
export type RoomState = z.infer<typeof roomStateSchema>;
export type IceCandidate = z.infer<typeof iceCandidateSchema>;
export type SessionDescription = z.infer<typeof sessionDescriptionSchema>;
export type TransferOffer = z.infer<typeof transferOfferSchema>;
export type IceServerConfig = z.infer<typeof iceServerConfigSchema>;

/* -------------------------------------------------------------------------- */
/* Errors + acknowledgements                                                   */
/* -------------------------------------------------------------------------- */

export const SOCKET_ERROR_CODES = [
  'BAD_REQUEST',
  'ROOM_FULL',
  /** room:join: another live socket in the room already has this deviceUuid. */
  'DEVICE_IN_USE',
  /** pairing:create-pin / turn:credentials: too many requests from this socket; wait and retry. */
  'RATE_LIMITED',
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
  /** On PIN_INVALID: wrong tries left before the PIN is dropped. */
  attemptsLeft: z.number().int().min(0).optional(),
});

export type SocketErrorCode = z.infer<typeof socketErrorCodeSchema>;
export type SocketError = z.infer<typeof socketErrorSchema>;

/** Every ack-style event resolves to one of these. */
export type Ack<T> = { ok: true; data: T } | { ok: false; error: SocketError };
export type AckFn<T> = (result: Ack<T>) => void;

/* -------------------------------------------------------------------------- */
/* Client -> Server payloads                                                   */
/* -------------------------------------------------------------------------- */

/** The room is picked by the server from the client's network (REQ-1). */
export const joinRoomPayloadSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  deviceUuid: z.string().uuid(),
  label: labelSchema,
  platform: platformSchema,
  clientKind: clientKindSchema,
});

export const leaveRoomPayloadSchema = z.object({});

export const renamePayloadSchema = z.object({
  label: labelSchema,
});

/** Sent by the peer that will show the PIN; `to` is who must type it. */
export const createPinPayloadSchema = z.object({
  to: peerIdSchema,
});

export const redeemPinPayloadSchema = z.object({
  from: peerIdSchema,
  pin: pinSchema,
});

/** Either side: the sender cancels, the receiver declines. */
export const cancelPairingPayloadSchema = z.object({
  peer: peerIdSchema,
});

/**
 * UC-9: this device removed `peer` from its trusted devices, so `peer`
 * should too (it gets `pairing:forgotten` with the same shape, from us).
 */
export const forgetPairingPayloadSchema = z.object({
  peer: peerIdSchema,
});

/** Relayed verbatim to `to`; the server never inspects the SDP. */
export const offerPayloadSchema = z.object({
  roomId: roomIdSchema,
  to: peerIdSchema,
  description: sessionDescriptionSchema,
  offer: transferOfferSchema.optional(),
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

export type JoinRoomPayload = z.infer<typeof joinRoomPayloadSchema>;
export type LeaveRoomPayload = z.infer<typeof leaveRoomPayloadSchema>;
export type RenamePayload = z.infer<typeof renamePayloadSchema>;
export type CreatePinPayload = z.infer<typeof createPinPayloadSchema>;
export type RedeemPinPayload = z.infer<typeof redeemPinPayloadSchema>;
export type CancelPairingPayload = z.infer<typeof cancelPairingPayloadSchema>;
export type ForgetPairingPayload = z.infer<typeof forgetPairingPayloadSchema>;
export type OfferPayload = z.infer<typeof offerPayloadSchema>;
export type AnswerPayload = z.infer<typeof answerPayloadSchema>;
export type IcePayload = z.infer<typeof icePayloadSchema>;

/* -------------------------------------------------------------------------- */
/* Server -> Client payloads                                                   */
/* -------------------------------------------------------------------------- */

export const roomJoinedPayloadSchema = roomStateSchema.extend({
  self: peerSchema,
});

/** The create-pin ack, to the sender only (CO-2). */
export const pinIssuedPayloadSchema = z.object({
  pin: pinSchema,
  expiresAt: z.number().int(),
});

/** To the receiver: `from` wants to pair. Never carries the PIN. */
export const pairingRequestPayloadSchema = z.object({
  from: peerIdSchema,
});

/** To both sides once the PIN matched (CO-3). */
export const pairedPayloadSchema = z.object({
  peer: peerIdSchema,
});

/** To the other side when a pairing ends without a match. */
export const pairingFailedPayloadSchema = z.object({
  peer: peerIdSchema,
  reason: z.enum(['expired', 'attempts', 'cancelled', 'left']),
});

/** Same shape as the outbound relay, but addressed by `from`. */
export const incomingOfferPayloadSchema = z.object({
  roomId: roomIdSchema,
  from: peerIdSchema,
  description: sessionDescriptionSchema,
  offer: transferOfferSchema.optional(),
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

/**
 * The turn:credentials ack. `expiresAt` (epoch ms) is when the credentials
 * stop working; ask again before then. Empty `iceServers` = this server has
 * no TURN configured: use STUN only.
 */
export const turnCredentialsPayloadSchema = z.object({
  iceServers: z.array(iceServerConfigSchema),
  expiresAt: z.number().int(),
});

export type RoomJoinedPayload = z.infer<typeof roomJoinedPayloadSchema>;
export type PinIssuedPayload = z.infer<typeof pinIssuedPayloadSchema>;
export type PairingRequestPayload = z.infer<typeof pairingRequestPayloadSchema>;
export type PairedPayload = z.infer<typeof pairedPayloadSchema>;
export type PairingFailedPayload = z.infer<typeof pairingFailedPayloadSchema>;
export type IncomingOfferPayload = z.infer<typeof incomingOfferPayloadSchema>;
export type IncomingAnswerPayload = z.infer<typeof incomingAnswerPayloadSchema>;
export type IncomingIcePayload = z.infer<typeof incomingIcePayloadSchema>;
export type TurnCredentialsPayload = z.infer<typeof turnCredentialsPayloadSchema>;

/* -------------------------------------------------------------------------- */
/* Event names                                                                 */
/* -------------------------------------------------------------------------- */

export const EVENTS = {
  room: {
    join: 'room:join',
    leave: 'room:leave',
    rename: 'room:rename',
    peers: 'room:peers',
  },
  pairing: {
    createPin: 'pairing:create-pin',
    redeemPin: 'pairing:redeem-pin',
    cancel: 'pairing:cancel',
    request: 'pairing:request',
    paired: 'pairing:paired',
    failed: 'pairing:failed',
    forget: 'pairing:forget',
    forgotten: 'pairing:forgotten',
  },
  signal: {
    offer: 'signal:offer',
    answer: 'signal:answer',
    ice: 'signal:ice-candidate',
  },
  turn: {
    credentials: 'turn:credentials',
  },
  error: 'error',
} as const;

/* -------------------------------------------------------------------------- */
/* Socket.IO typed interfaces                                                  */
/* -------------------------------------------------------------------------- */

export interface ClientToServerEvents {
  'room:join': (payload: JoinRoomPayload, ack: AckFn<RoomJoinedPayload>) => void;
  'room:leave': (payload: LeaveRoomPayload, ack: AckFn<null>) => void;
  'room:rename': (payload: RenamePayload, ack: AckFn<null>) => void;

  'pairing:create-pin': (payload: CreatePinPayload, ack: AckFn<PinIssuedPayload>) => void;
  'pairing:redeem-pin': (payload: RedeemPinPayload, ack: AckFn<null>) => void;
  'pairing:cancel': (payload: CancelPairingPayload, ack: AckFn<null>) => void;
  'pairing:forget': (payload: ForgetPairingPayload, ack: AckFn<null>) => void;

  'signal:offer': (payload: OfferPayload, ack: AckFn<null>) => void;
  'signal:answer': (payload: AnswerPayload, ack: AckFn<null>) => void;
  'signal:ice-candidate': (payload: IcePayload, ack: AckFn<null>) => void;

  /** No payload: emit with the ack only. Joined sockets only; rate-limited. */
  'turn:credentials': (ack: AckFn<TurnCredentialsPayload>) => void;
}

export interface ServerToClientEvents {
  /** The full list, pushed to the whole room on every join/leave/rename. */
  'room:peers': (payload: RoomState) => void;

  'pairing:request': (payload: PairingRequestPayload) => void;
  'pairing:paired': (payload: PairedPayload) => void;
  'pairing:failed': (payload: PairingFailedPayload) => void;
  /** `peer` no longer trusts this device: drop it too. */
  'pairing:forgotten': (payload: ForgetPairingPayload) => void;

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
}
