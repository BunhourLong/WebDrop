import type { Platform } from '@shared/events';

const PLATFORM_NAMES: Record<Platform, string> = {
  android: 'Android',
  ios: 'iOS',
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
};

/** Ionicons glyph for each platform, shown before the meta line. */
export const PLATFORM_ICONS = {
  android: 'logo-android',
  ios: 'logo-apple',
  windows: 'logo-windows',
  macos: 'logo-apple',
  linux: 'logo-tux',
} as const satisfies Record<Platform, string>;

/**
 * The line under a device's name: "macOS · Browser", or just "iOS app" when
 * the app already names the platform.
 */
export function deviceMeta(platform: Platform, clientKind: string): string {
  const name = PLATFORM_NAMES[platform];
  if (!clientKind) return name;
  // "iOS app" already says iOS (and keeps its own capitals).
  if (clientKind.toLowerCase().startsWith(name.toLowerCase()))
    return clientKind;
  return `${name} · ${clientKind.charAt(0).toUpperCase()}${clientKind.slice(
    1,
  )}`;
}
