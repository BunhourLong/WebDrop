/**
 * In-memory persistence, behind an interface so it can be swapped for Redis
 * (or anything else) without touching the services that use it.
 *
 * Deliberately no DB / Redis / auth library yet.
 *
 * Stub bodies — signatures and the Map layout are final.
 */
import type { Peer, PeerId, Pin, RoomId } from '@shared/events';

export interface RoomRecord {
  id: RoomId;
  peers: Map<PeerId, Peer>;
  createdAt: number;
}

export interface PinRecord {
  pin: Pin;
  roomId: RoomId;
  expiresAt: number;
}

/** Everything the services need from storage. Implement this to swap backends. */
export interface Store {
  // rooms
  createRoom(room: RoomRecord): void;
  getRoom(roomId: RoomId): RoomRecord | undefined;
  deleteRoom(roomId: RoomId): void;
  addPeer(roomId: RoomId, peer: Peer): void;
  removePeer(roomId: RoomId, peerId: PeerId): void;
  findRoomIdByPeer(peerId: PeerId): RoomId | undefined;

  // pins
  savePin(record: PinRecord): void;
  getPin(pin: Pin): PinRecord | undefined;
  deletePin(pin: Pin): void;
  deleteExpiredPins(now: number): number;
}

export function createMemoryStore(): Store {
  /** roomId -> room */
  const rooms = new Map<RoomId, RoomRecord>();
  /** peerId -> roomId, so disconnects are O(1) instead of a scan */
  const peerRooms = new Map<PeerId, RoomId>();
  /** pin -> pin record */
  const pins = new Map<Pin, PinRecord>();

  void rooms;
  void peerRooms;
  void pins;

  return {
    createRoom: () => {
      throw new Error('memory.store.createRoom: not implemented');
    },
    getRoom: () => {
      throw new Error('memory.store.getRoom: not implemented');
    },
    deleteRoom: () => {
      throw new Error('memory.store.deleteRoom: not implemented');
    },
    addPeer: () => {
      throw new Error('memory.store.addPeer: not implemented');
    },
    removePeer: () => {
      throw new Error('memory.store.removePeer: not implemented');
    },
    findRoomIdByPeer: () => {
      throw new Error('memory.store.findRoomIdByPeer: not implemented');
    },
    savePin: () => {
      throw new Error('memory.store.savePin: not implemented');
    },
    getPin: () => {
      throw new Error('memory.store.getPin: not implemented');
    },
    deletePin: () => {
      throw new Error('memory.store.deletePin: not implemented');
    },
    deleteExpiredPins: () => {
      throw new Error('memory.store.deleteExpiredPins: not implemented');
    },
  };
}

/** Process-wide singleton used by the services. */
export const store: Store = createMemoryStore();
