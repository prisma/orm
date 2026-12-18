import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: [
    'src/exports/test.ts',
    'src/exports/control.ts',
    'src/exports/control-adapter.ts',
    'src/exports/connection-capabilities.ts',
    'src/exports/contract-entry.ts',
    'src/exports/ir.ts',
    'src/exports/migration.ts',
    'src/exports/pack.ts',
    'src/exports/runtime.ts',
    'src/exports/verify.ts',
    'src/exports/diff.ts',
    'src/exports/psl-build.ts',
    'src/exports/psl-infer.ts',
  ],
});
