import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: {
    'extended-json': 'src/exports/extended-json.ts',
    index: 'src/exports/index.ts',
    'mongodb-types': 'src/exports/mongodb-types.ts',
  },
});
