import type { Platform } from '@webdrop/shared';
import type { Storage } from './storage';
import type { Device } from './useRoom';

/** DESIGN §5 `webdrop.device`: this install's identity, made once. */
export const DEVICE_KEY = 'webdrop.device';

type StoredDevice = {
  uuid: string;
  label: string;
  platform: Platform;
  createdAt: number;
};

// Typed here: apps/app compiles this without the DOM lib.
declare const crypto: { getRandomValues(array: Uint8Array): Uint8Array };

/**
 * RFC 4122 v4 from `crypto.getRandomValues`: the browser has it, native gets
 * it from react-native-get-random-values (Hermes has no Web Crypto).
 */
export function uuidV4(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return h.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

/**
 * The stored identity, or a new one saved on first launch. `fresh` gives the
 * first label and the runtime platform/kind; only uuid + label persist.
 */
export function loadDevice(
  storage: Storage,
  fresh: Omit<Device, 'deviceUuid'>,
  now = Date.now(),
): Device {
  const raw = storage.getString(DEVICE_KEY);
  const saved: StoredDevice = raw
    ? JSON.parse(raw)
    : {
        uuid: uuidV4(),
        label: fresh.label,
        platform: fresh.platform,
        createdAt: now,
      };
  if (!raw) storage.set(DEVICE_KEY, JSON.stringify(saved));
  return { ...fresh, deviceUuid: saved.uuid, label: saved.label };
}

/** Keeps a rename across restarts; the uuid never changes (CO-10). */
export function saveDeviceLabel(storage: Storage, label: string) {
  const raw = storage.getString(DEVICE_KEY);
  if (raw)
    storage.set(DEVICE_KEY, JSON.stringify({ ...JSON.parse(raw), label }));
}
