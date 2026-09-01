/**
 * Android implementation of the Peer contract.
 * Backed by react-native-webrtc (RTCPeerConnection / RTCDataChannel).
 *
 * Stub — install with:
 *   npm i -w @webdrop/app react-native-webrtc
 * then re-run the Android build (it is a native module and needs linking).
 */
import type { CreatePeer } from './peer';

export const createPeer: CreatePeer = () => {
  throw new Error('webrtc/peer.native: not implemented');
};
