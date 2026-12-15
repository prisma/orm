import sqliteAdapter from '@internal/adapter-sqlite/control';
import { defineConfig as ormConfig } from '@internal/config/config-types';
import sqliteDriver from '@internal/driver-sqlite/control';
import sql from '@internal/family-sql/control';
import sqlite from '@internal/target-sqlite/control';
import { definePrismaConfig } from '@prisma/cli-engine';
import { contract } from './contract';

export default definePrismaConfig({
  orm: ormConfig({
    family: sql,
    target: sqlite,
    adapter: sqliteAdapter,
    driver: sqliteDriver,
    extensions: [],
    contract: {
      source: { format: 'typescript', load: async () => ({ ok: true as const, value: contract }) },
      output: 'contract.json',
      types: 'contract.d.ts',
      typesModule: '@internal/sqlite/contract-types',
    },
    db: { connection: '{{DB_PATH}}' },
    migrations: { dir: 'migrations', module: '@internal/sqlite/migration' },
  }),
});
