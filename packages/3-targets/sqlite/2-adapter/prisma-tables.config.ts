/**
 * Authoring config for the contract space of Prisma's own tables, which the SQLite target package
 * carries on its control descriptor. It lives here, not in the target package, because a config
 * names an adapter and this adapter already depends on the target. It writes into the target
 * package: `pnpm emit:prisma-tables` emits `../1-target/src/contract.{json,d.ts}`, and a
 * migration's `migration.ts` re-emits its `ops.json` and `migration.json` with
 * `pnpm exec tsx ../1-target/migrations/<dir>/migration.ts --config prisma-tables.config.ts`.
 */

import { defineConfig as ormConfig } from '@internal/cli/config-types';
import sql from '@internal/family-sql/control';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import sqlite from '@internal/target-sqlite/control';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { definePrismaConfig } from '@prisma/cli-engine';
import sqliteAdapter from './src/exports/control';

export default definePrismaConfig({
  orm: ormConfig({
    family: sql,
    target: sqlite,
    adapter: sqliteAdapter,
    contract: {
      ...prismaContract('../1-target/src/contract.prisma', {
        output: '../1-target/src/contract.json',
        target: sqlite,
        createNamespace: sqliteCreateNamespace,
      }),
      typesModule: '#contract-types',
    },
    migrations: {
      dir: '../1-target/migrations',
      module: '@internal/target-sqlite/migration',
    },
  }),
});
