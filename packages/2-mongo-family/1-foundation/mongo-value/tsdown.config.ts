import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: {
    'extended-json': 'src/exports/extended-json.ts',
    index: 'src/exports/index.ts',
    'stored-values': 'src/exports/stored-values.ts',
  },
});
