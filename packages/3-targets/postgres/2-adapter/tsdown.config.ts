import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: [
    'src/exports/test.ts',
    'src/exports/adapter.ts',
    'src/exports/capabilities.ts',
    'src/exports/types.ts',
    'src/exports/column-types.ts',
    'src/exports/control.ts',
    'src/exports/runtime.ts',
    'src/exports/sql-renderer.ts',
  ],
});
