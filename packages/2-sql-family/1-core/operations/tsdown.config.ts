import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: [
    'src/exports/test.ts',
    'src/exports/family-wiring.ts',
    'src/index.ts',
    'src/exports/query-operation-settlement.ts',
  ],
});
