import postgresAdapter from '@internal/adapter-postgres/control';
import { defineConfig as ormConfig } from '@internal/config/config-types';
import postgresDriver from '@internal/driver-postgres/control';
import sql from '@internal/family-sql/control';
import postgres from '@internal/target-postgres/control';
import { ok } from '@internal/utils/result';
import { definePrismaConfig } from '@prisma/cli-engine';

export default definePrismaConfig({
  orm: ormConfig({
    family: sql,
    target: postgres,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions: [],
    contract: {
      source: {
        format: 'typescript',
        inputs: ['./contract.ts'],
        load: async () => {
          const { contract } = await import('./contract');
          return ok(contract);
        },
      },
      output: '{{OUTPUT_DIR}}/contract.json',
      typesModule: '@internal/postgres/contract-types',
    },
  }),
});
