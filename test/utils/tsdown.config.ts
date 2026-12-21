import { defineConfig } from '@repo/tsdown';

export default defineConfig({
  entry: {
    index: 'src/exports/index.ts',
    'another-arktype-copy': 'src/another-arktype-copy.ts',
    ci: 'src/ci.ts',
    'contract-factories': 'src/contract-factories.ts',
    'data-loss-expectations': 'src/data-loss-expectations.ts',
    'column-descriptors': 'src/column-descriptors.ts',
    'json-schema-param-keys': 'src/json-schema-param-keys.ts',
    'lowered-params': 'src/lowered-params.ts',
    'mysql-database': 'src/mysql-database.ts',
    'operation-descriptors': 'src/operation-descriptors.ts',
    'policy-rule': 'src/policy-rule.ts',
    'semantic-lines': 'src/semantic-lines.ts',
    'temporal-fallback-entries': 'src/temporal-fallback-entries.ts',
    timeouts: 'src/timeouts.ts',
    'typed-expectations': 'src/typed-expectations.ts',
  },
  external: ['@internal/contract', 'arktype', '@prisma/dev', 'mariadb', 'pg', 'vitest', /^node:/],
  outDir: 'dist/exports',
  // Keep manual exports to preserve root "." mapping with this custom outDir layout.
  exports: { enabled: false },
  dts: { enabled: true, sourcemap: true },
  sourcemap: true,
});
