import postgresAdapter from '@internal/adapter-postgres/control';
import { defineConfig as ormConfig } from '@internal/config/config-types';
import postgresDriver from '@internal/driver-postgres/control';
import sql from '@internal/family-sql/control';
import { typescriptContract } from '@internal/sql-contract-ts/config-types';
import postgres from '@internal/target-postgres/control';
import { definePrismaConfig } from '@prisma/cli-engine';
import { workspaceTypesModule } from '@repo/test-utils';
import { contract } from './contract';
import { extensions } from './packs';

export default definePrismaConfig({
  orm: ormConfig({
    family: sql,
    target: postgres,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions,
    contract: {
      ...typescriptContract(contract, 'output/contract.json'),
      typesModule: workspaceTypesModule.postgres,
    },
  }),
});
