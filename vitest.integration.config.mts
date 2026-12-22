import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Real Android SDK / emulator tests. They skip themselves when no SDK is detected.
export default defineConfig({
  resolve: {
    alias: {
      '@shared': path.resolve(import.meta.dirname, 'shared'),
      '@backend': path.resolve(import.meta.dirname, 'backend'),
    },
  },
  test: {
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 600000,
    hookTimeout: 600000,
    pool: 'forks',
    fileParallelism: false,
  },
});
