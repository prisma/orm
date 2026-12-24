import { asNamespaceId, type Contract, coreHash, profileHash } from '@internal/contract/types';
import {
  APP_SPACE_ID,
  type MigrationOperationPolicy,
} from '@internal/framework-components/control';
import { SqlStorage } from '@internal/sql-contract/types';
import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import {
  PostgresDatabaseSchemaNode,
  postgresCreateNamespace,
} from '@internal/target-postgres/types';
import { applicationDomainOf } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  controlAdapter,
  createDriver,
  createTestDatabase,
  familyInstance,
  frameworkComponents,
  type PostgresControlDriver,
  postgresTargetDescriptor,
  resetDatabase,
  synthEdges,
  testTimeout,
} from './fixtures/runner-fixtures';

const POLICY: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};
const INDEX = 'item_exact';

interface ItemIndex {
  readonly columns: readonly IndexColumn[];
  readonly opclasses?: Readonly<Record<string, string>>;
  readonly type?: string;
}

function contractWith(index?: ItemIndex): Contract<SqlStorage> {
  const text = { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false };
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('index-column-opclass'),
    storage: new SqlStorage({
      storageHash: coreHash('index-column-opclass'),
      namespaces: {
        public: postgresCreateNamespace({
          id: asNamespaceId('public'),
          entries: {
            table: {
              item: {
                columns: {
                  id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false },
                  title: text,
                  slug: text,
                  tags: { dataType: 'pg/jsonb', codecId: 'pg/jsonb@1', nullable: false },
                },
                primaryKey: { columns: ['id'] },
                uniques: [],
                indexes: index === undefined ? [] : [{ name: INDEX, unique: false, ...index }],
                foreignKeys: [],
              },
            },
          },
        }),
      },
    }),
    domain: applicationDomainOf({ models: {} }),
    roots: {},
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

describe('index columns with an operator class against Postgres', { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createTestDatabase();
  }, testTimeout);

  afterAll(async () => {
    await database?.close();
  }, testTimeout);

  beforeEach(async () => {
    driver = await createDriver(database.connectionString);
    await resetDatabase(driver);
    await driver.query(
      'CREATE TABLE item (id int PRIMARY KEY, title text NOT NULL, slug text NOT NULL, tags jsonb NOT NULL)',
    );
  }, testTimeout);

  afterEach(async () => {
    await driver?.close();
  }, testTimeout);

  async function introspect(contract: Contract<SqlStorage>) {
    const schema = await familyInstance.introspect({ driver, contract });
    PostgresDatabaseSchemaNode.assert(schema);
    return schema;
  }

  async function plan(contract: Contract<SqlStorage>) {
    return postgresTargetDescriptor.createPlanner(controlAdapter).plan({
      contract,
      schema: await introspect(contract),
      policy: POLICY,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
  }

  async function run(contract: Contract<SqlStorage>, planned: Awaited<ReturnType<typeof plan>>) {
    if (planned.kind !== 'success') throw new Error(JSON.stringify(planned.conflicts));
    return postgresTargetDescriptor.createRunner(familyInstance).execute({
      driver,
      perSpaceOptions: [
        {
          space: APP_SPACE_ID,
          plan: planned.plan,
          migrationEdges: synthEdges(planned.plan),
          driver,
          destinationContract: contract,
          policy: POLICY,
          frameworkComponents,
        },
      ],
    });
  }

  async function verify(contract: Contract<SqlStorage>) {
    const result = familyInstance.verifySchema({
      contract,
      schema: await introspect(contract),
      strict: true,
      frameworkComponents,
    });
    return result.schema.issues;
  }

  async function liveIndex(contract: Contract<SqlStorage>) {
    const index = (await introspect(contract)).namespaces['public']?.tables['item']?.indexes.find(
      (candidate) => candidate.name === INDEX,
    );
    const definition = await driver.query<{ definition: string }>(
      'SELECT pg_get_indexdef(oid) AS definition FROM pg_class WHERE relname = $1',
      [INDEX],
    );
    return {
      definition: definition.rows[0]?.definition.replace(/^.* USING /, ''),
      columns: index?.columns,
      opclasses: index?.liveOpclasses,
    };
  }

  it.each([
    {
      label: 'a class that is not the default',
      index: { columns: ['tags'], opclasses: { tags: 'jsonb_path_ops' }, type: 'gin' },
      live: {
        definition: 'gin (tags jsonb_path_ops)',
        columns: ['tags'],
        opclasses: ['jsonb_path_ops'],
      },
    },
    {
      label: 'the default class',
      index: { columns: ['tags'], opclasses: { tags: 'jsonb_ops' }, type: 'gin' },
      live: { definition: 'gin (tags)', columns: ['tags'], opclasses: ['jsonb_ops'] },
    },
    {
      label: 'a class with an ordering, beside a plain column',
      index: {
        columns: [{ name: 'title', direction: 'desc', nulls: 'last' }, 'slug'],
        opclasses: { title: 'text_pattern_ops' },
      },
      live: {
        definition: 'btree (title text_pattern_ops DESC NULLS LAST, slug)',
        columns: [{ name: 'title', direction: 'desc', nulls: 'last' }, 'slug'],
        opclasses: ['text_pattern_ops', 'text_ops'],
      },
    },
  ] satisfies readonly { label: string; index: ItemIndex; live: unknown }[])(
    'creates an exact-named index with $label, then verifies and plans nothing',
    { timeout: testTimeout },
    async ({ index, live }) => {
      const contract = contractWith(index);
      const applied = await run(contract, await plan(contract));

      expect(applied.ok ? undefined : applied.failure).toBeUndefined();
      expect(await liveIndex(contract)).toEqual(live);
      expect(await verify(contract)).toEqual([]);
      expect(await plan(contract)).toMatchObject({ kind: 'success', plan: { operations: [] } });
    },
  );

  it('reports a live index of another class, naming both, and cannot plan the change', {
    timeout: testTimeout,
  }, async () => {
    await driver.query(`CREATE INDEX ${INDEX} ON item (slug, title)`);
    const contract = contractWith({
      columns: ['slug', 'title'],
      opclasses: { title: 'text_pattern_ops' },
    });

    expect(await verify(contract)).toEqual([
      expect.objectContaining({
        path: ['database', 'public', 'item', `index:${INDEX}`],
        explanation: {
          cause: 'differs',
          text: 'Column "title" of the index has the operator class "text_pattern_ops" in the contract, but "text_ops" in the database.',
        },
      }),
    ]);
    expect(await plan(contract)).toMatchObject({
      kind: 'failure',
      conflicts: [{ kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED' }],
    });
  });

  it('accepts a live index of any class when the contract states none', {
    timeout: testTimeout,
  }, async () => {
    await driver.query(`CREATE INDEX ${INDEX} ON item (title text_pattern_ops)`);
    const contract = contractWith({ columns: ['title'] });

    expect(await verify(contract)).toEqual([]);
    expect(await plan(contract)).toMatchObject({ kind: 'success', plan: { operations: [] } });
  });

  it('reads no class for an INCLUDE column', { timeout: testTimeout }, async () => {
    await driver.query(`CREATE INDEX ${INDEX} ON item (title text_pattern_ops) INCLUDE (slug)`);

    expect(await liveIndex(contractWith())).toEqual({
      definition: 'btree (title text_pattern_ops) INCLUDE (slug)',
      columns: ['title', 'slug'],
      opclasses: ['text_pattern_ops', undefined],
    });
  });

  it('fails the schema verification after a migration that finds the index in place with another class', {
    timeout: testTimeout,
  }, async () => {
    const contract = contractWith({
      columns: ['title'],
      opclasses: { title: 'text_pattern_ops' },
    });
    const planned = await plan(contract);
    await driver.query(`CREATE INDEX ${INDEX} ON item (title)`);

    const applied = await run(contract, planned);

    expect(applied.ok ? undefined : applied.failure).toMatchObject({
      code: 'MIGRATION.SCHEMA_VERIFY_FAILED',
      why: expect.stringContaining(
        'the operator class "text_pattern_ops" in the contract, but "text_ops" in the database',
      ),
    });
  });
});
