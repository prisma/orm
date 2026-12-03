import { sqliteAdapterCapabilities } from '@internal/adapter-sqlite/adapter';
import sqliteAdapter from '@internal/adapter-sqlite/control';
import { defineConfig as ormConfig } from '@internal/sqlite/config';
import { definePrismaConfig } from '@prisma/cli-engine';

const capabilities = sqliteAdapterCapabilities.filter(
  (capability) => capability !== 'db.returning' && capability !== 'db.insertOnConflictTarget',
);

const orm = ormConfig({ contract: './contract.prisma', output: 'generated' });

export default definePrismaConfig({
  orm: {
    ...orm,
    adapter: { ...sqliteAdapter, capabilities },
  },
});
