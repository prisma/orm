/**
 * A column default in a Prisma 8 schema that calls pgcrypto, on a new database.
 */

import { fileURLToPath } from 'node:url';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';
import sqlFamily from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { capabilityMixins } from '@internal/postgres/config';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import postgresTarget from '@internal/target-postgres/control';
import postgresPack from '@internal/target-postgres/pack';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import pgcrypto from '../src/exports/control';
import { controlClient } from './helpers/control';

const serializer = new PostgresContractSerializer();
type SqlContract = Parameters<typeof serializer.serializeContract>[0];

async function load(name: string) {
  const path = fileURLToPath(new URL(`./fixtures/${name}.prisma`, import.meta.url));
  const stack = createControlStack({
    family: sqlFamily,
    target: postgresTarget,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions: [pgcrypto],
  });
  const loaded = await prismaContract(path, {
    capabilityMixins,
    target: postgresPack,
    createNamespace: postgresCreateNamespace,
  }).source.load({
    composedExtensions: [pgcrypto.id],
    defaultNamespaceId: stack.target.defaultNamespaceId,
    composedExtensionContracts: new Map(),
    authoringContributions: stack.authoringContributions,
    codecLookup: stack.codecLookup,
    dataTypes: stack.dataTypes,
    controlMutationDefaults: stack.controlMutationDefaults,
    generatorFunctions: stack.generatorFunctions,
    resolvedInputs: [path],
  });
  if (!loaded.ok) expect.unreachable(JSON.stringify(loaded.failure, null, 2));
  return loaded.value as SqlContract;
}

async function initNewDatabase(schema: string) {
  const contract = await load(schema);
  const database = await createDevDatabase();
  let control: Awaited<ReturnType<typeof controlClient>> | undefined;
  const close = async () => {
    await control?.close();
    await database.close();
  };
  try {
    control = await controlClient(database.connectionString);
    const init = await control.dbInit(contract);
    return { contract, control, connectionString: database.connectionString, init, close };
  } catch (error) {
    await close();
    throw error;
  }
}

describe('a column default in a Prisma 8 schema that calls pgcrypto', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  it('is created by db init after the extension, written as PostgreSQL reads it back', async () => {
    const created = await initNewDatabase('schema-default-cast');
    try {
      if (!created.init.ok) expect.unreachable(JSON.stringify(created.init.failure, null, 2));
      const second = await created.control.planUpdate(created.contract);
      if (!second.ok) expect.unreachable(JSON.stringify(second.failure, null, 2));
      const rows = await withClient(
        created.connectionString,
        async (client) =>
          (await client.query('INSERT INTO account (id) VALUES (1) RETURNING token')).rows,
      );

      expect({ rows, secondPlan: second.value.plan.operations }).toEqual({
        rows: [{ token: expect.stringMatching(/^[0-9a-f]{32}$/) }],
        secondPlan: [],
      });
    } finally {
      await created.close();
    }
  });

  it('is refused by the schema check without the cast PostgreSQL adds', async () => {
    const created = await initNewDatabase('schema-default');
    try {
      expect(created.init).toMatchObject({
        ok: false,
        failure: {
          code: 'MIGRATION.SCHEMA_VERIFY_FAILED',
          why: expect.stringContaining("sql`encode(gen_random_bytes(16), 'hex'::text)`"),
        },
      });
    } finally {
      await created.close();
    }
  });
});
