import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: [
    'src/exports/enum-codec-errors.ts',
    'src/exports/control.ts',
    'src/exports/execution.ts',
    'src/exports/migration.ts',
  ],
});
