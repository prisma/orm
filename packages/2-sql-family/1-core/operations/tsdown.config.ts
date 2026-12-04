import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: ['src/index.ts', 'src/exports/query-operation-settlement.ts'],
});
