import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: {
    test: 'src/exports/test.ts',
    'family-wiring': 'src/exports/family-wiring.ts',
    index: 'src/exports/index.ts',
    'test/utils': 'test/utils.ts',
  },
  // Keep manual exports to preserve stable root/subpath mapping.
  exports: { enabled: false },
});
