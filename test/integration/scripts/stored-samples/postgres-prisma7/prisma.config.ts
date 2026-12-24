import { definePrismaConfig } from '@prisma/cli-engine';
import {
  defineConfig as ormConfig,
  postgres18,
  postgresDriver,
  prisma7Schema,
} from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: prisma7Schema('contract.prisma', {
      requiredCapabilities: [...postgres18, ...postgresDriver],
    }),
    db: { connection: process.env['DATABASE_URL'] ?? '' },
  }),
});
