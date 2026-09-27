/**
 * Room logic. Pure — this module never imports socket.io and never touches a
 * Socket or Server instance, so it can be unit-tested with no server running.
 *
 * Handlers call into here and do the emitting themselves. Expected failures
 * throw RoomError, whose code the handler acks as-is.
 */
import { randomUUID } from 'node:crypto';
import type {
  Peer,
  PeerId,
  Platform,
  RoomId,
  RoomState,
  SocketErrorCode,
} from '@shared/events';
import { env } from '../config/env.js';
import { store } from '../store/memory.store.js';

export interface CreateRoomInput {
  peerId: PeerId;
  displayName: string;
  platform: Platform;
}

export interface JoinRoomInput extends CreateRoomInput {
  roomId: RoomId;
}

export interface JoinResult {
  room: RoomState;
  self: Peer;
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

/** Cryptographically random, URL-safe room id. */
export function generateRoomId(): RoomId {
  return randomUUID();
}

export function createRoom(input: CreateRoomInput): JoinResult {
  assertNotInOtherRoom(input.peerId);
  const self = toPeer(input);
  const roomId = generateRoomId();
  store.createRoom({
    id: roomId,
    peers: new Map([[self.id, self]]),
    createdAt: Date.now(),
  });
  return { room: stateOf(roomId), self };
}

export function joinRoom(input: JoinRoomInput): JoinResult {
  const room = store.getRoom(input.roomId);
  if (!room) throw new RoomError('ROOM_NOT_FOUND', 'That room does not exist');

  // Joining a room you're already in is a no-op (e.g. a retried request).
  const existing = room.peers.get(input.peerId);
  if (existing) return { room: stateOf(room.id), self: existing };

  assertNotInOtherRoom(input.peerId);
  if (room.peers.size >= env.MAX_ROOM_PEERS) {
    throw new RoomError('ROOM_FULL', 'That room is full');
  }

  const self = toPeer(input);
  store.addPeer(room.id, self);
  return { room: stateOf(room.id), self };
}

export function leaveRoom(roomId: RoomId, peerId: PeerId): void {
  if (!isPeerInRoom(roomId, peerId)) {
    throw new RoomError('NOT_IN_ROOM', 'You are not a member of that room');
  }
  removeAndPrune(roomId, peerId);
}

/** Called on socket disconnect; returns the room the peer was removed from. */
export function removePeerEverywhere(peerId: PeerId): RoomId | undefined {
  const roomId = store.findRoomIdByPeer(peerId);
  if (roomId) removeAndPrune(roomId, peerId);
  return roomId;
}

export function getRoomState(roomId: RoomId): RoomState | undefined {
  return store.getRoom(roomId) ? stateOf(roomId) : undefined;
}

/** True when `peerId` is a member of `roomId` — used to authorise relays. */
export function isPeerInRoom(roomId: RoomId, peerId: PeerId): boolean {
  return store.getRoom(roomId)?.peers.has(peerId) ?? false;
}

function toPeer(input: CreateRoomInput): Peer {
  return {
    id: input.peerId,
    displayName: input.displayName,
    platform: input.platform,
  };
}

function stateOf(roomId: RoomId): RoomState {
  const room = store.getRoom(roomId);
  return { roomId, peers: room ? [...room.peers.values()] : [] };
}

/** One room per peer, or the old room keeps a ghost member that can relay. */
function assertNotInOtherRoom(peerId: PeerId): void {
  if (store.findRoomIdByPeer(peerId)) {
    throw new RoomError('BAD_REQUEST', 'Leave your current room first');
  }
}

/** Empty rooms are dropped at once. */
function removeAndPrune(roomId: RoomId, peerId: PeerId): void {
  store.removePeer(roomId, peerId);
  if (store.getRoom(roomId)?.peers.size === 0) store.deleteRoom(roomId);
}
