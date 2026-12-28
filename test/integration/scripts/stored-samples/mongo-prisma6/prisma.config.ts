import { definePrismaConfig } from '@prisma/cli-engine';
import { defineConfig as ormConfig, prisma6Schema } from '@prisma/orm-mongo/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: prisma6Schema('./contract.prisma'),
    db: { connection: process.env['DATABASE_URL'] ?? '' },
  }),
});
