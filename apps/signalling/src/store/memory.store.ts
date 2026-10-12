/**
 * In-memory persistence, behind an interface so it can be swapped for Redis
 * (or anything else) without touching the services that use it.
 *
 * Deliberately no DB / Redis / auth library yet.
 */
import type { Peer, PeerId, Pin, RoomId } from '@shared/events';

/** Socket ids never contain a space, so this key can't collide. */
const pairKey = (from: PeerId, to: PeerId): string => `${from} ${to}`;

export interface RoomRecord {
  id: RoomId;
  peers: Map<PeerId, Peer>;
  createdAt: number;
}

/** A PIN `from` showed and only `to` may redeem (D2). One per pair. */
export interface PinRecord {
  from: PeerId;
  to: PeerId;
  pin: Pin;
  roomId: RoomId;
  expiresAt: number;
  attemptsLeft: number;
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
  getPin(from: PeerId, to: PeerId): PinRecord | undefined;
  deletePin(from: PeerId, to: PeerId): void;
  /** Drops every PIN `peerId` sent or received; returns them. */
  deletePinsOf(peerId: PeerId): PinRecord[];
  /** Returns the dropped records. */
  deleteExpiredPins(now: number): PinRecord[];
}

export function createMemoryStore(): Store {
  /** roomId -> room */
  const rooms = new Map<RoomId, RoomRecord>();
  /** peerId -> roomId, so disconnects are O(1) instead of a scan */
  const peerRooms = new Map<PeerId, RoomId>();
  /** pairKey(from, to) -> pin record */
  const pins = new Map<string, PinRecord>();

  /** ponytail: full scan; PINs live 60 s, so the map stays tiny. */
  const dropWhere = (match: (record: PinRecord) => boolean): PinRecord[] => {
    const dropped: PinRecord[] = [];
    for (const [key, record] of pins) {
      if (match(record)) {
        pins.delete(key);
        dropped.push(record);
      }
    }
    return dropped;
  };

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
      pins.set(pairKey(record.from, record.to), record);
    },
    getPin: (from, to) => pins.get(pairKey(from, to)),
    deletePin: (from, to) => {
      pins.delete(pairKey(from, to));
    },
    deletePinsOf: (peerId) =>
      dropWhere((record) => record.from === peerId || record.to === peerId),
    deleteExpiredPins: (now) => dropWhere((record) => record.expiresAt <= now),
  };
}

/** Process-wide singleton used by the services. */
export const store: Store = createMemoryStore();
