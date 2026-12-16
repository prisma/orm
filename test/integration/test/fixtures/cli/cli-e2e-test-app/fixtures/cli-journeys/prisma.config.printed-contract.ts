// The config a project switches to after `prisma contract print`: the same
// database, now read from the Prisma 8 PSL the command wrote, whose
// capabilities block lists what the contract requires.
import { defineConfig as postgres } from '@internal/postgres/config';
import { definePrismaConfig } from '@prisma/cli-engine';

export default definePrismaConfig({
  orm: postgres({
    contract: './contract.prisma',
    db: {
      connection: '{{DB_URL}}',
    },
    migrations: {
      dir: 'migrations',
    },
  }),
});
