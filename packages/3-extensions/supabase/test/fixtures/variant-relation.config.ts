import postgresAdapter from '@internal/adapter-postgres/control';
import { defineConfig as ormConfig } from '@internal/cli/config-types';
import postgresDriverDescriptor from '@internal/driver-postgres/control';
import sql from '@internal/family-sql/control';
import { postgres18, postgresDriver } from '@internal/postgres/config';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import postgres from '@internal/target-postgres/control';
import postgresPackRef from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { definePrismaConfig } from '@prisma/cli-engine';
import { workspaceTypesModule } from '@repo/test-utils';
import supabasePack from '../../src/exports/pack';

// A polymorphic model whose variant holds a relation into the Supabase space. Emitted through the
// real pipeline via this package's `emit` script — never hand-edited.
export default definePrismaConfig({
  orm: ormConfig({
    family: sql,
    target: postgres,
    adapter: postgresAdapter,
    driver: postgresDriverDescriptor,
    extensions: [supabasePack],
    contract: {
      ...prismaContract('./variant-relation/contract.prisma', {
        requiredCapabilities: [...postgres18, ...postgresDriver],
        output: 'variant-relation/contract.json',
        target: postgresPackRef,
        createNamespace: postgresCreateNamespace,
      }),
      typesModule: workspaceTypesModule.postgres,
    },
    migrations: {
      dir: 'migrations',
    },
  }),
});
