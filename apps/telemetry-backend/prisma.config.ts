import { config, prismaPostgres, service } from '@prisma/composer-prisma-cloud/control';
import { defineConfig as orm } from '@prisma/orm-postgres/config';
import { definePrismaConfig } from 'prisma/config';
import { MIGRATE_COMMAND } from './migrate-command.ts';

export default definePrismaConfig({
  deploy: config('prisma-next-telemetry', {
    database: prismaPostgres({
      migrate: MIGRATE_COMMAND,
    }),
    events: service({
      dir: '.',
      install: 'pnpm install --frozen-lockfile',
      build: 'pnpm run bundle',
      start: 'TRUST_FORWARDED_FOR=1 bun dist/server.js',
    }),
  }),
  orm: orm({ contract: './src/prisma/contract.prisma' }),
});
