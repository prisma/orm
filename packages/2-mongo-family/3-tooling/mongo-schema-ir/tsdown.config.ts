import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: {
    'exports/index': 'src/exports/index.ts',
    'exports/index-filter': 'src/exports/index-filter.ts',
  },
  exports: { enabled: false },
});
