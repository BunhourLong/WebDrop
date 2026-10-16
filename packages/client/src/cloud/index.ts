/**
 * The cloud data layer (SP4). Each app builds one with its own SDK ports:
 *   apps/web/src/services/firebase, apps/app/app/services/firebase.
 *
 * Every device has a session: `session.start()` signs in anonymously when
 * there is none (Oct 15), so pairs, pairings and renames reach the cloud
 * with no account. Local storage stays the screens' source and is a cache:
 * writes go local first, and `start()` pulls this device's cloud data in.
 *
 * INTEGRATION NOTE (HistoryLogger, not built yet): when transfer history
 * lands (GOAL 3.2), `HistoryLogger.record(record)` should save the record
 * locally, then call `cloud.gateway.uploadTransfer(record)` without awaiting
 * it, and `cloud.gateway.onSynced(record.id, ...)` to flip its `synced` flag.
 */
import {
  pairingRecordSchema,
  trustedPairSchema,
} from '@webdrop/shared/firestore';
import type { HistoryEntry } from '../history';
import type { Storage } from '../storage';
import type { TrustedPeer } from '../trusted';
import { createCloudGateway, type CloudGateway } from './cloudGateway';
import { createDataSelector, type DataSelector } from './dataSelector.useQuery';
import {
  clearGuestData,
  localDeviceIdentity,
  localTrustedPairs,
  mergeCloudIntoLocal,
} from './local';
import type { AuthPort, FirestorePort } from './ports';
import { createSessionManager, type SessionManager } from './sessionManager';

export * from './cloudGateway';
export * from './dataSelector.useQuery';
export * from './local';
export * from './ports';
export * from './sessionManager';

/** What `useRoom` reports, so the cloud can follow SP2's TrustStore and renames. */
export type RoomHooks = {
  /** `peer` was paired and saved as trusted under `peerUuid`. */
  onTrusted?(peerUuid: string, peer: TrustedPeer): void;
  /** `peerUuid` was removed from the trusted peers (UC-9). */
  onForgotten?(peerUuid: string): void;
  /** This device's new label was saved. */
  onRenamed?(label: string): void;
  /** A pairing ended and was saved to the local history. */
  onHistory?(entry: HistoryEntry): void;
};

export type Cloud = {
  gateway: CloudGateway;
  /** Reads for screens; see dataSelector.useQuery.ts. */
  selector: DataSelector;
  session: SessionManager;
  /** Pass to `useRoom`: mirrors pairs, removals and renames to the cloud when signed in. */
  roomHooks: RoomHooks;
};

export type CreateCloudOptions = {
  store: FirestorePort;
  auth: AuthPort;
  /** The app's LocalStore. */
  storage: Storage;
  isOnline: () => boolean;
  log?: (message: string, err?: unknown) => void;
  now?: () => number;
};

export function createCloud({
  store,
  auth,
  storage,
  isOnline,
  log = (message, err) => console.warn(`[cloud] ${message}`, err ?? ''),
  now = Date.now,
}: CreateCloudOptions): Cloud {
  const localDevice = () => localDeviceIdentity(storage);
  const gateway = createCloudGateway({
    store,
    user: () => auth.currentUser(),
    localDeviceUuid: () => localDevice()?.deviceUuid,
    log,
    now,
  });
  const session = createSessionManager({
    auth,
    store,
    gateway,
    localDevice,
    localPairs: () => localTrustedPairs(storage),
    clearGuestData: () => clearGuestData(storage),
    saveToLocal: (pairs, pairings) => {
      const device = localDevice();
      if (device) {
        mergeCloudIntoLocal(storage, device.deviceUuid, pairs, pairings);
      }
    },
    isOnline,
    log,
    now,
  });
  const roomHooks: RoomHooks = {
    onTrusted(peerUuid, peer) {
      const device = localDevice();
      const pair = trustedPairSchema.safeParse({
        peerUuid,
        peerLabel: peer.label.trim(),
        peerPlatform: peer.platform,
        pairedAt: peer.pairedAt,
        lastUsedAt: peer.lastUsedAt,
      });
      if (!device || !pair.success) return;
      gateway
        .upsertPair(pair.data, device.deviceUuid)
        .catch(err => log('upsertPair failed', err));
    },
    onForgotten(peerUuid) {
      const device = localDevice();
      if (!device) return;
      gateway
        .deletePair(peerUuid, device.deviceUuid)
        .catch(err => log('deletePair failed', err));
    },
    onRenamed() {
      const device = localDevice();
      if (!device) return;
      gateway
        .upsertDevice({ ...device, lastSeenAt: now() })
        .catch(err => log('upsertDevice failed', err));
    },
    onHistory(entry) {
      const device = localDevice();
      const record = pairingRecordSchema.safeParse({
        id: entry.id,
        deviceUuid: device?.deviceUuid,
        peerUuid: entry.deviceUuid,
        peerLabel: entry.label.trim(),
        peerPlatform: entry.platform,
        role: entry.role,
        outcome: entry.outcome,
        at: entry.at,
      });
      if (!record.success) return;
      gateway
        .uploadPairing(record.data)
        .catch(err => log('uploadPairing failed', err));
    },
  };
  const selector = createDataSelector({
    store,
    user: () => auth.currentUser(),
    localDeviceUuid: () => localDevice()?.deviceUuid,
    log,
  });
  return { gateway, selector, session, roomHooks };
}
