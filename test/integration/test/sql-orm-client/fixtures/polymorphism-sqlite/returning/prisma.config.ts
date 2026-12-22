import { defineConfig as ormConfig, sqlite3_38, sqliteDriver } from '@internal/sqlite/config';
import { definePrismaConfig } from '@prisma/cli-engine';

export default definePrismaConfig({
  orm: ormConfig({
    contract: {
      path: '../contract.prisma',
      requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
    },
    output: 'generated',
  }),
});
