import { mysql8_4, mysqlDriver, defineConfig as ormConfig } from '@internal/mysql/config';
import { definePrismaConfig } from '@prisma/cli-engine';

export default definePrismaConfig({
  orm: ormConfig({
    contract: { path: './contract.prisma', requiredCapabilities: [...mysql8_4, ...mysqlDriver] },
    output: '.',
    db: { connection: '{{DB_URL}}' },
    migrations: { dir: 'migrations' },
  }),
});
