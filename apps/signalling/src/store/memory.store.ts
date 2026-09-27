/**
 * In-memory persistence, behind an interface so it can be swapped for Redis
 * (or anything else) without touching the services that use it.
 *
 * Deliberately no DB / Redis / auth library yet.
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

  /** Drops the index entry only if it still points at this room. */
  const unindex = (peerId: PeerId, roomId: RoomId): void => {
    if (peerRooms.get(peerId) === roomId) peerRooms.delete(peerId);
  };

  return {
    createRoom: (room) => {
      rooms.set(room.id, room);
      for (const peerId of room.peers.keys()) peerRooms.set(peerId, room.id);
    },
    getRoom: (roomId) => rooms.get(roomId),
    deleteRoom: (roomId) => {
      const room = rooms.get(roomId);
      if (!room) return;
      for (const peerId of room.peers.keys()) unindex(peerId, roomId);
      rooms.delete(roomId);
    },
    addPeer: (roomId, peer) => {
      const room = rooms.get(roomId);
      if (!room) throw new Error(`memory.store.addPeer: no room ${roomId}`);
      room.peers.set(peer.id, peer);
      peerRooms.set(peer.id, roomId);
    },
    removePeer: (roomId, peerId) => {
      rooms.get(roomId)?.peers.delete(peerId);
      unindex(peerId, roomId);
    },
    findRoomIdByPeer: (peerId) => peerRooms.get(peerId),
    savePin: (record) => {
      pins.set(record.pin, record);
    },
    getPin: (pin) => pins.get(pin),
    deletePin: (pin) => {
      pins.delete(pin);
    },
    deleteExpiredPins: (now) => {
      let dropped = 0;
      for (const [pin, record] of pins) {
        if (record.expiresAt <= now) {
          pins.delete(pin);
          dropped++;
        }
      }
      return dropped;
    },
  };
}

/** Process-wide singleton used by the services. */
export const store: Store = createMemoryStore();
