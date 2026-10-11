const path = require('path');
// Expo's Metro config is what gives us `react-native-web` aliasing, web asset
// handling and the `--web` bundler for free — no hand-rolled webpack config.
// The project stays bare RN: this is build tooling only.
const { getDefaultConfig } = require('expo/metro-config');

/**
 * Metro configuration (npm workspaces monorepo)
 * https://docs.expo.dev/guides/monorepos/
 *
 * `apps/app` is not the repo root, so Metro has to be told to
 *   1. watch the whole monorepo (shared packages live outside this folder), and
 *   2. resolve modules from BOTH the local and the hoisted `node_modules`.
 */
const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Watch the monorepo root so edits in packages/* trigger a rebuild.
config.watchFolders = [monorepoRoot];

// npm hoists to the root; anything version-conflicted would stay local.
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules'),
];

// Resolve only through nodeModulesPaths above, so a stray nested node_modules
// can't shadow the hoisted copy (avoids duplicate React / duplicate renderer).
config.resolver.disableHierarchicalLookup = true;

// @react-native-vector-icons/common has an optional `require('expo-font')` for
// runtime font loading. We don't use it (fonts are bundled on Android, and
// @font-face'd in index.web.js), and its expo-modules-core dep can't resolve
// here, so it resolves to an empty module.
config.resolver.resolveRequest = (context, moduleName, platform) =>
  moduleName === 'expo-font'
    ? { type: 'empty' }
    : context.resolveRequest(context, moduleName, platform);

// --- RN 0.87 / Expo SDK 57 compatibility shim -------------------------------
// @expo/metro-config@57 targets RN 0.86 and calls
// `require('react-native/rn-get-polyfills')()`. RN 0.87 deleted that file and
// is not in its package `exports`, so bundling fails with:
//   Package subpath './rn-get-polyfills' is not defined by "exports"
// RN 0.87's own @react-native/metro-config does exactly this instead, so this
// restores stock behaviour rather than inventing any. Remove once the Expo SDK
// officially supports RN 0.87.
config.serializer.getPolyfills = () => require('@react-native/js-polyfills')();
// Same story for images: RN 0.87 dropped @react-native/assets-registry, which
// Expo still points at, so every bundled .png fails to resolve on Android.
config.transformer.assetRegistryPath = 'react-native/asset-registry';

module.exports = config;
