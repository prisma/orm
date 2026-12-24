import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: {
    'extended-json': 'src/exports/extended-json.ts',
    'extended-json-reader': 'src/exports/extended-json-reader.ts',
    index: 'src/exports/index.ts',
    'mongodb-types': 'src/exports/mongodb-types.ts',
    'stored-values': 'src/exports/stored-values.ts',
  },
});
