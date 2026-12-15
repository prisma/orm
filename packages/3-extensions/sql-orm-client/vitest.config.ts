import { timeouts } from '@repo/test-utils';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    testTimeout: timeouts.typeScriptCompilation,
    hookTimeout: timeouts.vitestPackageDefault,
    typecheck: {
      include: ['test/**/*.test-d.ts'],
    },
  },
});
