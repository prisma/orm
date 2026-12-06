import { definePrismaConfig } from '@prisma/cli-engine';
import { mysql8_4, mysqlDriver, defineConfig as ormConfig } from '@prisma/orm-mysql/config';

const connection = process.env['MYSQL_URL'];

export default definePrismaConfig({
  orm: ormConfig({
    contract: {
      path: './prisma/contract.prisma',
      requiredCapabilities: [...mysql8_4, ...mysqlDriver],
    },
    output: './src/prisma',
    ...(connection === undefined ? {} : { db: { connection } }),
  }),
});
