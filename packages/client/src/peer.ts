/**
 * Platform-agnostic peer connection contract. Each app implements it in its
 * own services/: apps/app with react-native-webrtc, apps/web with the
 * browser's RTCPeerConnection.
 */
import type { IceCandidate, PeerId, SessionDescription } from '@webdrop/shared';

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
  /** Bytes queued on the data channel, not yet sent. */
  readonly bufferedAmount: number;
  /** Resolves on the channel's `bufferedamountlow` (threshold LOW_WATER). */
  drained(): Promise<void>;
  close(): void;
}

export type CreatePeer = (options: PeerOptions) => Peer;
