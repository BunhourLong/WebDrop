import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

// 19006 is already in the signalling server's CORS_ORIGINS; strictPort fails
// loudly instead of drifting to a port the server would refuse.
const port = { port: 19006, strictPort: true };

export default defineConfig({
  plugins: [react()],
  server: port,
  preview: port,
  test: {
    environment: 'jsdom',
    // Need the emulators: `npm run firebase:test` (vitest.emulator.config.ts).
    exclude: [...configDefaults.exclude, '**/*.emulator.test.ts'],
  },
});
