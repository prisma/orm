import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: {
    'bson-scalar-key': 'src/exports/bson-scalar-key.ts',
    'bson-text': 'src/exports/bson-text.ts',
    'extended-json': 'src/exports/extended-json.ts',
    index: 'src/exports/index.ts',
  },
});
