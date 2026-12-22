import { defineConfig as ormConfig, sqlite3_38, sqliteDriver } from '@internal/sqlite/config';
import { definePrismaConfig } from '@prisma/cli-engine';

const requiredCapabilities = [...sqlite3_38, ...sqliteDriver].filter(
  (capability) => capability !== 'db.returning' && capability !== 'db.insertOnConflictTarget',
);

export default definePrismaConfig({
  orm: ormConfig({
    contract: { path: './contract.prisma', requiredCapabilities },
    output: 'generated',
  }),
});
