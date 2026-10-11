const path = require('path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

/**
 * Metro configuration (npm workspaces monorepo)
 * https://reactnative.dev/docs/metro
 *
 * `apps/app` is not the repo root, so Metro has to be told to
 *   1. watch the whole monorepo (packages/* live outside this folder), and
 *   2. resolve modules from BOTH the local and the hoisted `node_modules`.
 */
const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

module.exports = mergeConfig(getDefaultConfig(projectRoot), {
  // Watch the monorepo root so edits in packages/* trigger a rebuild.
  watchFolders: [monorepoRoot],
  resolver: {
    // npm hoists to the root; anything version-conflicted would stay local.
    nodeModulesPaths: [
      path.resolve(projectRoot, 'node_modules'),
      path.resolve(monorepoRoot, 'node_modules'),
    ],
    // Resolve only through nodeModulesPaths above, so a stray nested
    // node_modules can't shadow the hoisted copy (no duplicate React).
    disableHierarchicalLookup: true,
  },
});
