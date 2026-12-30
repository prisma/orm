import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: {
    test: 'src/exports/test.ts',
    'family-wiring': 'src/exports/family-wiring.ts',
    'contract-builder': 'src/exports/contract-builder.ts',
    'config-types': 'src/exports/config-types.ts',
  },
});
