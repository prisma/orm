import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: {
    index: 'src/exports/index.ts',
    'exports/shared-collections': 'src/exports/shared-collections.ts',
    'exports/contract-free': 'src/exports/contract-free.ts',
  },
});
