import type { Peer, Platform } from '@webdrop/shared';
import { readJson, type Storage } from './storage';

/**
 * DESIGN §5 `webdrop.trusted`, keyed by the peer's device UUID (never its IP
 * or label). `useRoom` reports every change through its hooks, which mirror
 * it to the cloud when signed in.
 */
export const TRUSTED_KEY = 'webdrop.trusted';

export type TrustedPeer = {
  label: string;
  platform: Platform;
  pairedAt: number;
  lastUsedAt: number;
};
export type TrustedPeers = Record<string, TrustedPeer>;

export function loadTrusted(storage: Storage): TrustedPeers {
  return readJson<TrustedPeers>(storage, TRUSTED_KEY, {});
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

/** O(1): whether `peerUuid` is in the trusted map. */
export function isTrusted(trusted: TrustedPeers, peerUuid: string): boolean {
  return Object.prototype.hasOwnProperty.call(trusted, peerUuid);
}

/** Forgets `peerUuid` (UC-9); returns the new map. */
export function removeTrusted(
  storage: Storage,
  peerUuid: string,
): TrustedPeers {
  const { [peerUuid]: _removed, ...trusted } = loadTrusted(storage);
  storage.set(TRUSTED_KEY, JSON.stringify(trusted));
  return trusted;
}

/**
 * Sets a trusted peer's `lastUsedAt` (e.g. after a transfer); returns the new
 * map. A peer that isn't trusted is left out.
 */
export function touchTrusted(
  storage: Storage,
  peerUuid: string,
  now = Date.now(),
): TrustedPeers {
  const trusted = loadTrusted(storage);
  if (!isTrusted(trusted, peerUuid)) return trusted;
  const next = {
    ...trusted,
    [peerUuid]: { ...trusted[peerUuid], lastUsedAt: now },
  };
  storage.set(TRUSTED_KEY, JSON.stringify(next));
  return next;
}

/** Merges `peers` in; for a peer known to both, the newer `lastUsedAt` wins. */
export function mergeTrusted(storage: Storage, peers: TrustedPeers): void {
  const trusted = loadTrusted(storage);
  for (const [uuid, peer] of Object.entries(peers)) {
    if (!trusted[uuid] || peer.lastUsedAt > trusted[uuid].lastUsedAt) {
      trusted[uuid] = peer;
    }
  }
  storage.set(TRUSTED_KEY, JSON.stringify(trusted));
}
