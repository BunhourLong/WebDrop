/**
 * Reads the guest's local data (LocalStore = the Storage contract) in the
 * shapes the cloud layer writes.
 */
import {
  deviceIdentitySchema,
  trustedPairSchema,
  type DeviceIdentity,
  type TrustedPair,
} from '@webdrop/shared/firestore';
import { DEVICE_KEY } from '../device';
import { HISTORY_KEY } from '../history';
import type { Storage } from '../storage';
import { TRUSTED_KEY, loadTrusted } from '../trusted';

const localIdentitySchema = deviceIdentitySchema.omit({ lastSeenAt: true });

/**
 * This install's identity from `webdrop.device`, with its local `createdAt`
 * (D4). Undefined if none is saved or it can't be stored as is (e.g. a
 * label of only spaces).
 */
export function localDeviceIdentity(
  storage: Storage,
): Omit<DeviceIdentity, 'lastSeenAt'> | undefined {
  const raw = storage.getString(DEVICE_KEY);
  if (!raw) return undefined;
  const saved = JSON.parse(raw) as Record<string, unknown>;
  const parsed = localIdentitySchema.safeParse({
    deviceUuid: saved.uuid,
    label: typeof saved.label === 'string' ? saved.label.trim() : saved.label,
    platform: saved.platform,
    createdAt: saved.createdAt,
  });
  return parsed.success ? parsed.data : undefined;
}

/**
 * Every trusted peer in `webdrop.trusted` as a TrustedPair. Peers the cloud
 * can't store (e.g. a device UUID that isn't v4) stay local only.
 */
export function localTrustedPairs(storage: Storage): TrustedPair[] {
  return Object.entries(loadTrusted(storage)).flatMap(([peerUuid, p]) => {
    const parsed = trustedPairSchema.safeParse({
      peerUuid,
      peerLabel: p.label.trim(),
      peerPlatform: p.platform,
      pairedAt: p.pairedAt,
      lastUsedAt: p.lastUsedAt,
    });
    return parsed.success ? [parsed.data] : [];
  });
}

/** Guest data: trusted pairs and history. The device identity stays. */
export function clearGuestData(storage: Storage): void {
  storage.delete(TRUSTED_KEY);
  storage.delete(HISTORY_KEY);
}
