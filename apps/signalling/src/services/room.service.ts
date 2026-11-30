/**
 * Room logic. Pure — this module never imports socket.io and never touches a
 * Socket or Server instance, so it can be unit-tested with no server running.
 *
 * There is one room per network (REQ-1): the handler derives the room key from
 * the connection with networkKey(), so clients never pick a room.
 *
 * Handlers call into here and do the emitting themselves. Expected failures
 * throw RoomError, whose code the handler acks as-is.
 */
import { BlockList, isIP } from 'node:net';
import { createHmac, randomBytes } from 'node:crypto';
import type {
  Peer,
  PeerId,
  Platform,
  RoomId,
  RoomJoinedPayload,
  RoomState,
  SocketErrorCode,
} from '@shared/events';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { store } from '../store/memory.store.js';

export interface JoinRoomInput {
  roomKey: RoomId;
  peerId: PeerId;
  deviceUuid: string;
  label: string;
  platform: Platform;
  clientKind: string;
}

/** A failure the handler should report as-is, with its socket error code. */
export class RoomError extends Error {
  constructor(
    readonly code: SocketErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Addresses that only exist inside a LAN; all of them share one room. */
const PRIVATE = new BlockList();
PRIVATE.addSubnet('10.0.0.0', 8);
PRIVATE.addSubnet('172.16.0.0', 12);
PRIVATE.addSubnet('192.168.0.0', 16);
PRIVATE.addSubnet('127.0.0.0', 8);
PRIVATE.addSubnet('169.254.0.0', 16);
PRIVATE.addAddress('::1', 'ipv6');
PRIVATE.addSubnet('fc00::', 7, 'ipv6');
PRIVATE.addSubnet('fe80::', 10, 'ipv6');

/** Per-process secret, so a room key can't be traced back to an IP. */
const KEY_SECRET = randomBytes(32);

/** Headers a reverse proxy adds; any of them means "not a direct client". */
const PROXY_HEADERS = [
  'x-forwarded-for',
  'forwarded',
  'cf-connecting-ip',
  'true-client-ip',
  'x-real-ip',
];

export type ConnectionHeaders = Record<string, string | string[] | undefined>;

const header = (headers: ConnectionHeaders, name: string) => {
  const value = headers[name];
  return (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
};

let warnedMisconfigured = false;

/**
 * The room key for a connection: devices behind the same public IPv4, or in
 * the same IPv6 /64, share a room; that is "the same Wi-Fi" as the server
 * can see it. The client IP comes from, in order: `ipHeader` (one the edge
 * proxy overwrites, never the client), X-Forwarded-For through `hops`
 * trusted proxies (earlier entries are client-controlled), the socket.
 *
 * Fails closed: if the connection came through a proxy yet the IP found is
 * private, that is the proxy's own address (the setup is wrong), and using
 * it would put every user in one room. The connection gets a room of its own
 * instead (one per connection, so a repeated join is still a no-op), and the
 * server says which setting to fix. A server on the LAN
 * itself (no proxy headers) puts its private clients in one room.
 */
export function networkKey(
  address: string,
  headers: ConnectionHeaders = {},
  {
    hops = env.TRUST_PROXY_HOPS,
    ipHeader = env.CLIENT_IP_HEADER,
    /** The socket id: an isolated room stays the same for one connection. */
    connection = randomBytes(16).toString('hex'),
  } = {},
): RoomId {
  const forwarded = (header(headers, 'x-forwarded-for') ?? '')
    .split(',')
    .map((ip) => ip.trim())
    .filter(Boolean);
  const raw =
    (ipHeader && header(headers, ipHeader)) ||
    (hops > 0 && forwarded.at(-hops)) ||
    address;
  const ip = raw.replace(/^::ffff:(?=\d+\.)/i, '');
  const version = isIP(ip);
  const isPrivate = PRIVATE.check(ip, version === 6 ? 'ipv6' : 'ipv4');
  const proxied = PROXY_HEADERS.some((name) => header(headers, name));

  if (isPrivate && proxied) {
    if (!warnedMisconfigured) {
      warnedMisconfigured = true;
      logger.warn(
        'Clients reach the server through a proxy, but their IP is not ' +
          'configured, so each device is kept in a room of its own. Set ' +
          'CLIENT_IP_HEADER (cf-connecting-ip on Render) or TRUST_PROXY_HOPS.',
      );
    }
    return createHmac('sha256', KEY_SECRET)
      .update(`isolated:${connection}`)
      .digest('base64url');
  }

  const network = isPrivate
    ? 'lan'
    : version === 6
      ? ipv6Prefix(ip)
      : ip;
  return createHmac('sha256', KEY_SECRET).update(network).digest('base64url');
}

export function joinRoom(input: JoinRoomInput): RoomJoinedPayload {
  const room = store.getRoom(input.roomKey);

  // Joining the room you're already in is a no-op (e.g. a retried request).
  const existing = room?.peers.get(input.peerId);
  if (existing) return { ...stateOf(input.roomKey), self: existing };

  assertNotInOtherRoom(input.peerId);
  // Trust is keyed by deviceUuid, so two sockets must never share one in a
  // room: the second could pass as the first's trusted device. The client
  // retries, since its own dropped socket can linger until the ping times out.
  const taken = room
    ? [...room.peers.values()].some((p) => p.deviceUuid === input.deviceUuid)
    : false;
  if (taken) {
    throw new RoomError(
      'DEVICE_IN_USE',
      'This device is already connected to the room',
    );
  }
  if (room && room.peers.size >= env.MAX_ROOM_PEERS) {
    throw new RoomError('ROOM_FULL', 'That room is full');
  }

  const self: Peer = {
    id: input.peerId,
    deviceUuid: input.deviceUuid,
    label: input.label,
    platform: input.platform,
    clientKind: input.clientKind,
    joinedAt: Date.now(),
  };
  if (room) store.addPeer(room.id, self);
  else {
    store.createRoom({
      id: input.roomKey,
      peers: new Map([[self.id, self]]),
      createdAt: self.joinedAt,
    });
  }
  return { ...stateOf(input.roomKey), self };
}

/** Returns the room the peer left. */
export function leaveRoom(peerId: PeerId): RoomId {
  const roomKey = removePeerEverywhere(peerId);
  if (!roomKey) throw notInRoom();
  return roomKey;
}

/** Returns the room whose list changed (CO-10). */
export function renamePeer(peerId: PeerId, label: string): RoomId {
  const roomKey = store.findRoomIdByPeer(peerId);
  const peer = roomKey && store.getRoom(roomKey)?.peers.get(peerId);
  if (!roomKey || !peer) throw notInRoom();
  store.addPeer(roomKey, { ...peer, label });
  return roomKey;
}

/** Called on socket disconnect; returns the room the peer was removed from. */
export function removePeerEverywhere(peerId: PeerId): RoomId | undefined {
  const roomKey = store.findRoomIdByPeer(peerId);
  if (roomKey) removeAndPrune(roomKey, peerId);
  return roomKey;
}

export function getRoomState(roomKey: RoomId): RoomState | undefined {
  return store.getRoom(roomKey) ? stateOf(roomKey) : undefined;
}

/** The room `peerId` has joined, if any. */
export function roomOf(peerId: PeerId): RoomId | undefined {
  return store.findRoomIdByPeer(peerId);
}

/** True when `peerId` is a member of `roomId` — used to authorise relays. */
export function isPeerInRoom(roomId: RoomId, peerId: PeerId): boolean {
  return store.getRoom(roomId)?.peers.has(peerId) ?? false;
}

/** The first 4 groups of an IPv6 address, with `::` expanded. */
function ipv6Prefix(ip: string): string {
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const zeros =
    tail === undefined ? [] : Array(8 - h.length - t.length).fill('0');
  return [...h, ...zeros, ...t]
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':');
}

function stateOf(roomKey: RoomId): RoomState {
  const room = store.getRoom(roomKey);
  return { roomKey, peers: room ? [...room.peers.values()] : [] };
}

function notInRoom(): RoomError {
  return new RoomError('NOT_IN_ROOM', 'You are not in a room');
}

/** One room per peer, or the old room keeps a ghost member that can relay. */
function assertNotInOtherRoom(peerId: PeerId): void {
  if (store.findRoomIdByPeer(peerId)) {
    throw new RoomError('BAD_REQUEST', 'Leave your current room first');
  }
}

/** Empty rooms are dropped at once. */
function removeAndPrune(roomKey: RoomId, peerId: PeerId): void {
  store.removePeer(roomKey, peerId);
  if (store.getRoom(roomKey)?.peers.size === 0) store.deleteRoom(roomKey);
}
