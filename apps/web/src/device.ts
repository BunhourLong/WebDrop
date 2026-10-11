import type { Device } from '@webdrop/client';
import type { Platform } from '@webdrop/shared';

/**
 * The OS a user agent names. Phones first: Android's UA also says "Linux",
 * and iOS's says "like Mac OS X". iPadOS sends a Mac UA, so it reads macos.
 */
export function platformFromUserAgent(ua: string): Platform {
  if (/Android/.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/.test(ua)) return 'ios';
  if (/Windows/.test(ua)) return 'windows';
  if (/Mac/.test(ua)) return 'macos';
  return 'linux';
}

// ponytail: placeholder identity until SP2 ships the stored device UUID +
// label (DESIGN `webdrop.device`); every browser sends the same uuid today.
export const DEVICE: Device = {
  deviceUuid: '00000000-0000-4000-8000-000000000002',
  label: 'Web browser',
  platform: platformFromUserAgent(navigator.userAgent),
  clientKind: 'browser',
};
