import type { Peer, Platform } from '@webdrop/shared';
import type { Storage } from './storage';

/** DESIGN §5 `webdrop.trusted`, keyed by the peer's device UUID. */
export const TRUSTED_KEY = 'webdrop.trusted';

export type TrustedPeer = {
  label: string;
  platform: Platform;
  pairedAt: number;
  lastUsedAt: number;
};
export type TrustedPeers = Record<string, TrustedPeer>;

export function loadTrusted(storage: Storage): TrustedPeers {
  const raw = storage.getString(TRUSTED_KEY);
  return raw ? JSON.parse(raw) : {};
}

/** Saves `peer` as trusted (re-pairing refreshes it); returns the new map. */
export function trustPeer(
  storage: Storage,
  peer: Peer,
  now = Date.now(),
): TrustedPeers {
  const trusted = {
    ...loadTrusted(storage),
    [peer.deviceUuid]: {
      label: peer.label,
      platform: peer.platform,
      pairedAt: now,
      lastUsedAt: now,
    },
  };
  storage.set(TRUSTED_KEY, JSON.stringify(trusted));
  return trusted;
}
