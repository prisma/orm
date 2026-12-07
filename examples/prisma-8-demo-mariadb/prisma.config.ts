import { definePrismaConfig } from '@prisma/cli-engine';
import { mariadb10_11, mariadbDriver, defineConfig as ormConfig } from '@prisma/orm-mariadb/config';

const connection = process.env['MARIADB_URL'];

export default definePrismaConfig({
  orm: ormConfig({
    contract: {
      path: './prisma/contract.prisma',
      requiredCapabilities: [...mariadb10_11, ...mariadbDriver],
    },
    output: './src/prisma',
    ...(connection === undefined ? {} : { db: { connection } }),
  }),
});
