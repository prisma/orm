import { sqliteAdapterCapabilities } from '@internal/adapter-sqlite/adapter';
import sqliteAdapter from '@internal/adapter-sqlite/control';
import { defineConfig as ormConfig } from '@internal/sqlite/config';
import { definePrismaConfig } from '@prisma/cli-engine';

const {
  returning: _returning,
  insertOnConflictTarget: _target,
  ...db
} = sqliteAdapterCapabilities.db;

const orm = ormConfig({ contract: './contract.prisma', output: 'generated' });

export default definePrismaConfig({
  orm: {
    ...orm,
    adapter: { ...sqliteAdapter, capabilities: { ...sqliteAdapterCapabilities, db } },
  },
});
