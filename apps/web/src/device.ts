import { loadDevice } from '@webdrop/client';
import type { Platform } from '@webdrop/shared';
import { storage } from './services/storage';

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

/**
 * This browser's identity, made once and kept in `webdrop.device`. Read per
 * mount, so a saved rename shows after leaving Home.
 */
export const loadThisDevice = () =>
  loadDevice(storage, {
    label: 'Web browser',
    platform: platformFromUserAgent(navigator.userAgent),
    clientKind: 'browser',
  });
