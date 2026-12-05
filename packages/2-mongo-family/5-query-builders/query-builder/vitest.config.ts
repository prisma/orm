import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    typecheck: {
      include: ['test/**/*.test-d.ts'],
    },
  },
});
