/**
 * Column defaults: a default written in PSL creates the column, plans nothing more, and fills a new row. Adding a required hstore column to a table with rows fills them with an empty hstore.
 */

import { fileURLToPath } from 'node:url';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';
import sqlFamily from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { capabilityMixins } from '@internal/postgres/config';
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver as postgresDriverCapability,
} from '@internal/postgres/contract-builder';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import postgresTarget from '@internal/target-postgres/control';
import postgresPack from '@internal/target-postgres/pack';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hstore } from '../src/exports/column-types';
import hstoreControl from '../src/exports/control';
import hstorePack from '../src/exports/pack';
import { controlClient } from './helpers/control';

const schemaPath = fileURLToPath(new URL('./fixtures/defaults.prisma', import.meta.url));
const serializer = new PostgresContractSerializer();
type SqlContract = Parameters<typeof serializer.serializeContract>[0];

async function loadPsl(): Promise<SqlContract> {
  const stack = createControlStack({
    family: sqlFamily,
    target: postgresTarget,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions: [hstoreControl],
  });
  const loaded = await prismaContract(schemaPath, {
    capabilityMixins,
    target: postgresPack,
    createNamespace: postgresCreateNamespace,
  }).source.load({
    composedExtensions: [hstoreControl.id],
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

const itemContract = <const Extra extends boolean>(withAttributes: Extra) =>
  defineContract(
    {
      requiredCapabilities: [...postgres18, ...postgresDriverCapability],
      extensions: { hstore: hstorePack },
      entities: [extension('hstore')],
    },
    ({ field, model, type }) => ({
      models: {
        Item: model('Item', {
          fields: {
            id: field.column(type.Int()).id(),
            ...(withAttributes ? { attributes: field.column(hstore()) } : {}),
          },
        }).sql({ table: 'item' }),
      },
    }),
  );

describe('hstore column defaults', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeEach(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('creates PSL defaults, plans nothing more, and fills a new row with them', async () => {
    const contract = await loadPsl();
    const init = await control.dbInit(contract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const update = await control.planUpdate(contract);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));
    const rows = await withClient(database.connectionString, async (client) => {
      await client.query('INSERT INTO setting (id) VALUES (1)');
      return (
        await client.query(
          'SELECT hstore_to_json(empty) AS empty, hstore_to_json("values")::text AS "values", cardinality(history) AS history FROM setting',
        )
      ).rows;
    });

    expect({ secondPlan: update.value.plan.operations, rows }).toEqual({
      secondPlan: [],
      rows: [{ empty: {}, values: expect.any(String), history: 0 }],
    });
    expect(Object.entries(JSON.parse(rows[0].values))).toEqual(
      expect.arrayContaining([
        ['colour', 'red'],
        ['note', null],
        ['q"', "it's"],
        ['__proto__', 'p'],
      ]),
    );
  });

  it('fills the rows of a table with an empty hstore when a required column is added', async () => {
    const before = await control.dbInit(itemContract(false));
    if (!before.ok) expect.unreachable(JSON.stringify(before.failure, null, 2));
    await withClient(database.connectionString, (client) =>
      client.query('INSERT INTO item (id) VALUES (1)'),
    );

    const added = await control.applyUpdate(itemContract(true));
    if (!added.ok) expect.unreachable(JSON.stringify(added.failure, null, 2));
    const rows = await withClient(
      database.connectionString,
      async (client) =>
        (await client.query('SELECT id, attributes::text AS attributes FROM item')).rows,
    );

    expect(rows).toEqual([{ id: 1, attributes: '' }]);
  });
});
