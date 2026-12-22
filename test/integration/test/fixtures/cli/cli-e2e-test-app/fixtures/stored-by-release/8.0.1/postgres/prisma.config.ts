import { definePrismaConfig } from '@prisma/cli-engine';
import pgvector from '@prisma/orm-extension-pgvector/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';
import audit from './extension/control';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './contract.prisma',
    extensions: [pgvector, audit],
    db: { connection: process.env['DATABASE_URL'] ?? '' },
  }),
});
