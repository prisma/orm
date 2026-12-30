import { fileURLToPath } from 'node:url';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';
import sqlFamily from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { capabilityMixins } from '@internal/postgres/config';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import postgresTarget from '@internal/target-postgres/control';
import postgresPack from '@internal/target-postgres/pack';
import type { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { expect } from 'vitest';
import hstore from '../../src/exports/control';

type SqlContract = Parameters<PostgresContractSerializer['serializeContract']>[0];

/** The contract a PSL schema in `test/fixtures` builds with hstore composed. */
export async function loadPsl(fixture: string): Promise<SqlContract> {
  const schemaPath = fileURLToPath(new URL(`../fixtures/${fixture}`, import.meta.url));
  const stack = createControlStack({
    family: sqlFamily,
    target: postgresTarget,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions: [hstore],
  });
  const loaded = await prismaContract(schemaPath, {
    capabilityMixins,
    target: postgresPack,
    createNamespace: postgresCreateNamespace,
  }).source.load({
    composedExtensions: [hstore.id],
    defaultNamespaceId: stack.target.defaultNamespaceId,
    composedExtensionContracts: new Map(),
    authoringContributions: stack.authoringContributions,
    codecLookup: stack.codecLookup,
    dataTypes: stack.dataTypes,
    controlMutationDefaults: stack.controlMutationDefaults,
    generatorFunctions: stack.generatorFunctions,
    resolvedInputs: [schemaPath],
  });
  if (!loaded.ok) expect.unreachable(JSON.stringify(loaded.failure, null, 2));
  return loaded.value as SqlContract;
}
