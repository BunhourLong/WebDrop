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

const OS_NAMES: Record<Platform, string> = {
  android: 'Android',
  ios: 'iPhone',
  windows: 'Windows',
  macos: 'Mac',
  linux: 'Linux',
};

/**
 * A first label like "Chrome on Windows". Order matters: Edge and Opera
 * also say "Chrome", and Chrome also says "Safari".
 */
export function labelFromUserAgent(ua: string): string {
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
    ? 'Opera'
    : /Firefox\/|FxiOS/.test(ua)
    ? 'Firefox'
    : /Chrome\/|CriOS/.test(ua)
    ? 'Chrome'
    : /Safari\//.test(ua)
    ? 'Safari'
    : 'Web browser';
  const os = /iPad/.test(ua)
    ? 'iPad'
    : /CrOS/.test(ua)
    ? 'ChromeOS'
    : OS_NAMES[platformFromUserAgent(ua)];
  return `${browser} on ${os}`;
}

/**
 * This browser's identity, made once and kept in `webdrop.device`. Read per
 * mount, so a saved rename shows after leaving Home. The first label only
 * applies to a new identity; a saved one keeps its label.
 */
export const loadThisDevice = () =>
  loadDevice(storage, {
    label: labelFromUserAgent(navigator.userAgent),
    platform: platformFromUserAgent(navigator.userAgent),
    clientKind: 'browser',
  });
