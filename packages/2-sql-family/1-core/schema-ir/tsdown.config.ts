import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: [
    'src/exports/family-wiring.ts',
    'src/exports/test.ts',
    'src/index.ts',
    'src/exports/naming.ts',
    'src/exports/types.ts',
  ],
});
