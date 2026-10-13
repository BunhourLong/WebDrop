import { defineConfig } from 'vitest/config';

/**
 * The cloud layer against the Firebase emulators. Run from the repo root
 * with `npm run firebase:test`, which starts them first.
 */
export default defineConfig({
  test: {
    include: ['src/**/*.emulator.test.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
