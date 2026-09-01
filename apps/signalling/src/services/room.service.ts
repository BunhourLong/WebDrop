/**
 * Room logic. Pure — this module never imports socket.io and never touches a
 * Socket or Server instance, so it can be unit-tested with no server running.
 *
 * Handlers call into here and do the emitting themselves.
 *
 * Stub bodies; signatures are final.
 */
import type {
  Peer,
  PeerId,
  Platform,
  RoomId,
  RoomState,
} from '@shared/events';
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

void store;

/** Cryptographically random, URL-safe room id. */
export function generateRoomId(): RoomId {
  throw new Error('room.service.generateRoomId: not implemented');
}

export function createRoom(_input: CreateRoomInput): JoinResult {
  throw new Error('room.service.createRoom: not implemented');
}

export function joinRoom(_input: JoinRoomInput): JoinResult {
  throw new Error('room.service.joinRoom: not implemented');
}

export function leaveRoom(_roomId: RoomId, _peerId: PeerId): void {
  throw new Error('room.service.leaveRoom: not implemented');
}

/** Called on socket disconnect; returns the room the peer was removed from. */
export function removePeerEverywhere(_peerId: PeerId): RoomId | undefined {
  throw new Error('room.service.removePeerEverywhere: not implemented');
}

export function getRoomState(_roomId: RoomId): RoomState | undefined {
  throw new Error('room.service.getRoomState: not implemented');
}

/** True when `peerId` is a member of `roomId` — used to authorise relays. */
export function isPeerInRoom(_roomId: RoomId, _peerId: PeerId): boolean {
  throw new Error('room.service.isPeerInRoom: not implemented');
}
