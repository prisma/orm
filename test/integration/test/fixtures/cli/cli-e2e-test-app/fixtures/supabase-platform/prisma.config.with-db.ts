import postgresAdapter from '@internal/adapter-postgres/control';
import { defineConfig as ormConfig } from '@internal/cli/config-types';
import postgresDriver from '@internal/driver-postgres/control';
import supabasePack from '@internal/extension-supabase/pack';
import sql from '@internal/family-sql/control';
import postgres from '@internal/target-postgres/control';
import { definePrismaConfig } from '@prisma/cli-engine';
import { contract } from './contract';

export default definePrismaConfig({
  orm: ormConfig({
    family: sql,
    target: postgres,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions: [supabasePack],
    contract: {
      source: {
        format: 'typescript',
        load: async () => ({ ok: true as const, value: contract }),
      },
      output: 'output/contract.json',
      types: 'output/contract.d.ts',
      typesModule: '@internal/postgres/contract-types',
    },
    db: {
      connection: '{{DB_URL}}',
    },
    migrations: {
      dir: 'migrations',
      module: '@internal/postgres/migration',
    },
  }),
});
