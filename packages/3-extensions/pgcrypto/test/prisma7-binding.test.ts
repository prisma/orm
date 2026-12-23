import { fileURLToPath } from 'node:url';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';
import sqlFamily from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import {
  postgres18,
  postgresDriver as postgresDriverCapabilities,
} from '@internal/postgres/config';
import { prisma7Contract } from '@internal/sql-contract-prisma7/provider';
import postgresTarget from '@internal/target-postgres/control';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import pgcrypto from '../src/exports/control';
import { controlClient } from './helpers/control';

const serializer = new PostgresContractSerializer();
type SqlContract = Parameters<typeof serializer.serializeContract>[0];

const fixture = (name: string) =>
  fileURLToPath(new URL(`./fixtures/prisma7/${name}.prisma`, import.meta.url));

function load(name: string, composed: readonly (typeof pgcrypto)[] = [pgcrypto]) {
  const stack = createControlStack({
    family: sqlFamily,
    target: postgresTarget,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions: composed,
  });
  const path = fixture(name);
  return prisma7Contract(path, {
    binding: prisma7PostgresBinding,
    requiredCapabilities: [...postgres18, ...postgresDriverCapabilities],
  }).source.load({
    composedExtensions: stack.extensions.map((extension) => extension.id),
    defaultNamespaceId: stack.target.defaultNamespaceId,
    composedExtensionContracts: stack.extensionContracts,
    authoringContributions: stack.authoringContributions,
    codecLookup: stack.codecLookup,
    dataTypes: stack.dataTypes,
    controlMutationDefaults: stack.controlMutationDefaults,
    generatorFunctions: stack.generatorFunctions,
    resolvedInputs: [path],
  });
}

describe('a Prisma 7 schema that lists pgcrypto', () => {
  it('declares the extension in the contract, with the pack composed', async () => {
    const loaded = await load('schema');
    if (!loaded.ok) expect.unreachable(JSON.stringify(loaded.failure, null, 2));
    const json = JSON.parse(
      JSON.stringify(serializer.serializeContract(loaded.value as SqlContract)),
    );

    expect(json.storage.namespaces).toMatchObject({
      unbound: {
        entries: { extension: { pgcrypto: { kind: 'extension', name: 'pgcrypto' } } },
      },
    });
  });

  it('declares the extension without the pack composed, since pgcrypto adds no column type', async () => {
    const loaded = await load('schema', []);
    if (!loaded.ok) expect.unreachable(JSON.stringify(loaded.failure, null, 2));
    const json = JSON.parse(
      JSON.stringify(serializer.serializeContract(loaded.value as SqlContract)),
    );

    expect(json.storage.namespaces).toMatchObject({
      unbound: {
        entries: { extension: { pgcrypto: { kind: 'extension', name: 'pgcrypto' } } },
      },
    });
  });

  it('declares the extension in the schema the datasource names', async () => {
    const loaded = await load('schema-in-extensions');
    if (!loaded.ok) expect.unreachable(JSON.stringify(loaded.failure, null, 2));
    const json = JSON.parse(
      JSON.stringify(serializer.serializeContract(loaded.value as SqlContract)),
    );

    expect(json.storage.namespaces).toMatchObject({
      extensions: {
        entries: { extension: { pgcrypto: { kind: 'extension', name: 'pgcrypto' } } },
      },
    });
  });
});

describe('a Prisma 7 column default that calls pgcrypto', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  async function initNewDatabase(schema: string) {
    const loaded = await load(schema);
    if (!loaded.ok) expect.unreachable(JSON.stringify(loaded.failure, null, 2));
    const contract = loaded.value as SqlContract;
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

  it('is created by db init after the extension, written as PostgreSQL reads it back', async () => {
    const created = await initNewDatabase('schema-default-cast');
    try {
      if (!created.init.ok) expect.unreachable(JSON.stringify(created.init.failure, null, 2));
      const second = await created.control.planUpdate(created.contract);
      if (!second.ok) expect.unreachable(JSON.stringify(second.failure, null, 2));
      const rows = await withClient(
        created.connectionString,
        async (client) =>
          (await client.query('INSERT INTO "Account" (id) VALUES (1) RETURNING token')).rows,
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
