/**
 * The cloud data layer (SP4). Each app builds one with its own SDK ports:
 *   apps/web/src/services/firebase, apps/app/app/services/firebase.
 *
 * INTEGRATION NOTE (SP4 HistoryLogger, not built yet): when transfer history
 * lands (GOAL 3.2), `HistoryLogger.record(record)` should save the record
 * locally as now, then, only when `cloud.session.isSignedIn()`, call
 * `cloud.gateway.uploadTransfer(record)` without awaiting it, and
 * `cloud.gateway.onSynced(record.id, ...)` to flip its `synced` flag. Guest
 * records stay local and are never uploaded, not even on a later sign-in
 * (REQ-10, D5).
 */
import { trustedPairSchema } from '@webdrop/shared/firestore';
import type { Storage } from '../storage';
import type { TrustedPeer } from '../trusted';
import { createCloudGateway, type CloudGateway } from './cloudGateway';
import { createDataSelector, type DataSelector } from './dataSelector';
import {
  clearGuestData,
  localDeviceIdentity,
  localTrustedPairs,
} from './local';
import type { AuthPort, FirestorePort } from './ports';
import { createSessionManager, type SessionManager } from './sessionManager';

export * from './cloudGateway';
export * from './dataSelector';
export * from './dataSelector.useQuery';
export * from './local';
export * from './ports';
export * from './sessionManager';

/** What `useRoom` reports, so the cloud can follow SP2's TrustStore and renames. */
export type RoomHooks = {
  /** `peer` was paired and saved as trusted under `peerUuid`. */
  onTrusted?(peerUuid: string, peer: TrustedPeer): void;
  /** This device's new label was saved. */
  onRenamed?(label: string): void;
};

export type Cloud = {
  gateway: CloudGateway;
  /** Reads for screens; the hooks are in dataSelector.useQuery.ts. */
  selector: DataSelector;
  session: SessionManager;
  /** Pass to `useRoom`: mirrors pairs and renames to the cloud when signed in. */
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
    onRenamed() {
      const device = localDevice();
      if (!device) return;
      gateway
        .upsertDevice({ ...device, lastSeenAt: now() })
        .catch(err => log('upsertDevice failed', err));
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
