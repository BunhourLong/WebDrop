/**
 * Platform-agnostic peer connection contract. Each app implements it in its
 * own services/: apps/app with react-native-webrtc, apps/web with the
 * browser's RTCPeerConnection.
 */
import type {
  IceCandidate,
  IceServerConfig,
  PeerId,
  SessionDescription,
} from '@webdrop/shared';

export interface PeerEvents {
  onIceCandidate(candidate: IceCandidate): void;
  onConnectionStateChange(state: PeerConnectionState): void;
  onConnectionPath(path: ConnectionPath): void;
  onData(chunk: ArrayBuffer): void;
  onOpen(): void;
  onClose(): void;
}

export type ConnectionPath = 'direct' | 'relay' | 'unknown';

type IceStats = {
  type?: string;
  selectedCandidatePairId?: string;
  localCandidateId?: string;
  remoteCandidateId?: string;
  candidateType?: string;
};

export async function getSelectedConnectionPath(
  getStats: () => Promise<Pick<ReadonlyMap<string, unknown>, 'get' | 'values'>>,
): Promise<ConnectionPath> {
  try {
    const stats = await getStats();
    const transport = (Array.from(stats.values()) as IceStats[]).find(
      row => row.type === 'transport' && row.selectedCandidatePairId,
    );
    if (!transport?.selectedCandidatePairId) return 'unknown';

    const pair = stats.get(transport.selectedCandidatePairId) as
      | IceStats
      | undefined;
    const local =
      pair?.localCandidateId &&
      (stats.get(pair.localCandidateId) as IceStats | undefined)?.candidateType;
    const remote =
      pair?.remoteCandidateId &&
      (stats.get(pair.remoteCandidateId) as IceStats | undefined)
        ?.candidateType;
    if (local === 'relay' || remote === 'relay') return 'relay';
    return local && remote ? 'direct' : 'unknown';
  } catch {
    return 'unknown';
  }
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
  getTurnIceServers?(): Promise<IceServerConfig[]>;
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
