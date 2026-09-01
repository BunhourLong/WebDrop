/**
 * Platform-agnostic peer connection contract.
 *
 * Metro resolves `./peer` to peer.native.ts on android and peer.web.ts on web.
 * This file is the interface both implementations satisfy (and what TypeScript
 * sees when it resolves the bare specifier).
 */
import type { IceCandidate, PeerId, SessionDescription } from '@shared/events';

export interface PeerEvents {
  onIceCandidate(candidate: IceCandidate): void;
  onConnectionStateChange(state: PeerConnectionState): void;
  onData(chunk: ArrayBuffer): void;
  onOpen(): void;
  onClose(): void;
}

export type PeerConnectionState =
  | 'new'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'failed'
  | 'closed';

export interface PeerOptions {
  peerId: PeerId;
  iceServers: string[];
  handlers: Partial<PeerEvents>;
}

export interface Peer {
  readonly peerId: PeerId;
  readonly state: PeerConnectionState;

  createOffer(): Promise<SessionDescription>;
  createAnswer(offer: SessionDescription): Promise<SessionDescription>;
  setRemoteDescription(description: SessionDescription): Promise<void>;
  addIceCandidate(candidate: IceCandidate): Promise<void>;

  send(chunk: ArrayBuffer): void;
  close(): void;
}

export type CreatePeer = (options: PeerOptions) => Peer;

export const createPeer: CreatePeer = () => {
  throw new Error(
    'webrtc/peer: no platform implementation resolved (expected peer.native.ts or peer.web.ts)',
  );
};
