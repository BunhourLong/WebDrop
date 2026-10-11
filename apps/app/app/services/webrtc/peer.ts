/**
 * Android + iOS implementation of the Peer contract.
 * Backed by react-native-webrtc (RTCPeerConnection / RTCDataChannel).
 *
 * Stub — install with:
 *   npm i -w @webdrop/app react-native-webrtc
 * then rebuild Android and run pod install for iOS (native module).
 */
import type { CreatePeer } from '@webdrop/client';

export const createPeer: CreatePeer = () => {
  throw new Error('webrtc/peer: not implemented');
};
