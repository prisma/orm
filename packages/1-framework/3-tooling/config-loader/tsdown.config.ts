import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: {
    'exports/index': 'src/exports/index.ts',
    'exports/next-action-text': 'src/exports/next-action-text.ts',
  },
  // Keep manual exports to preserve stable root mapping.
  exports: { enabled: false },
});
