import {
  asNamespaceId,
  type Contract,
  coreHash,
  profileHash,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import {
  APP_SPACE_ID,
  planOriginOf,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import { SqlStorage, StorageTable } from '@internal/sql-contract/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createPostgresMigrationPlanner } from '../../src/core/migrations/planner';
import { postgresContractToSchema } from '../../src/core/migrations/postgres-contract-to-schema';
import { PostgresRlsEnablement } from '../../src/core/postgres-rls-enablement';
import { PostgresRlsPolicy } from '../../src/core/postgres-rls-policy';
import { PostgresSchema } from '../../src/core/postgres-schema';
import { postgresTypeComponents } from '../postgres-type-lookups';

const stubLowerer: ExecuteRequestLowerer = {
  lower: () => ({ sql: 'stub', params: [] }),
  renderColumnDefault: async () => '',
  lowerToExecuteRequest: async () => ({ sql: 'stub', params: [] }),
};

const columnTypes = {
  int4: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false },
  text: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false },
  status: {
    dataType: 'pg/enum',
    codecId: 'pg/enum@1',
    nullable: false,
    typeParams: { typeName: 'status' },
  },
} as const;

interface TableSpec {
  readonly columns: Readonly<Record<string, keyof typeof columnTypes>>;
  readonly primaryKeyName?: string;
  readonly unique?: string;
  /** An index on `id`, by its name. */
  readonly index?: string;
  /** A unique index on a column, named `<table>_<column>_uidx`. */
  readonly uniqueIndex?: string;
  /** Whether the table has a row-level security policy. */
  readonly policy?: true;
  /** A foreign key from the table's column to a column of another table. */
  readonly references?: { readonly column: string; readonly table: string; readonly to: string };
}

type Tables = Readonly<Record<string, TableSpec>>;

interface Options {
  /** The namespace every table is in. */
  readonly namespace?: string;
  /** An extension only the start contract has. */
  readonly droppedExtension?: string;
}

function index(name: string, column: string, unique: boolean) {
  return {
    naming: { kind: 'exact' as const, name },
    columns: [column],
    where: undefined,
    unique,
    type: undefined,
    options: undefined,
  };
}

function storageTable(name: string, spec: TableSpec, namespace: string): StorageTable {
  const { references } = spec;
  return new StorageTable({
    columns: Object.fromEntries(
      Object.entries(spec.columns).map(([column, type]) => [column, columnTypes[type]]),
    ),
    primaryKey: {
      columns: ['id'],
      ...(spec.primaryKeyName === undefined ? {} : { name: spec.primaryKeyName }),
    },
    foreignKeys:
      references === undefined
        ? []
        : [
            {
              source: {
                namespaceId: asNamespaceId(namespace),
                tableName: name,
                columns: [references.column],
              },
              target: {
                namespaceId: asNamespaceId(namespace),
                tableName: references.table,
                columns: [references.to],
              },
            },
          ],
    uniques: spec.unique === undefined ? [] : [{ columns: [spec.unique] }],
    indexes: [
      ...(spec.index === undefined ? [] : [index(spec.index, 'id', false)]),
      ...(spec.uniqueIndex === undefined
        ? []
        : [index(`${name}_${spec.uniqueIndex}_uidx`, spec.uniqueIndex, true)]),
    ],
  });
}

function policyOn(table: string, namespaceId: string): PostgresRlsPolicy {
  return new PostgresRlsPolicy({
    naming: { kind: 'exact', name: `${table}_readers` },
    tableName: table,
    namespaceId,
    operation: 'select',
    roles: ['app_user'],
    using: 'true',
    permissive: true,
    withCheck: undefined,
  });
}

/** A model per table, named as the table, each field stored in the column of the same name. */
function contract(
  seed: string,
  tables: Tables,
  namespace: string,
  extension?: string,
): Contract<SqlStorage> {
  const specs = Object.entries(tables);
  const secured = specs.filter(([, { policy }]) => policy === true).map(([table]) => table);
  const usesEnum = specs.some(([, { columns }]) => Object.values(columns).includes('status'));
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash(seed),
    storage: new SqlStorage({
      storageHash: coreHash(seed),
      namespaces: {
        [namespace]: new PostgresSchema({
          id: namespace,
          entries: {
            table: Object.fromEntries(
              specs.map(([table, spec]) => [table, storageTable(table, spec, namespace)]),
            ),
            policy: Object.fromEntries(
              secured.map((table) => [`${table}_readers`, policyOn(table, namespace)]),
            ),
            rls: Object.fromEntries(
              secured.map((table) => [
                table,
                new PostgresRlsEnablement({ tableName: table, namespaceId: namespace }),
              ]),
            ),
            ...(extension === undefined
              ? {}
              : { extension: { [extension]: { kind: 'extension', name: extension } } }),
            ...(usesEnum
              ? {
                  native_enum: {
                    status: { kind: 'postgres-enum', typeName: 'status', members: ['on', 'off'] },
                  },
                }
              : {}),
          },
        }),
      },
    }),
    roots: {},
    domain: applicationDomainOf({
      models: Object.fromEntries(
        specs.map(([table, { columns }]) => [
          table,
          {
            fields: Object.fromEntries(
              Object.entries(columns).map(([column, type]) => [
                column,
                { nullable: false, type: { kind: 'scalar', codecId: columnTypes[type].codecId } },
              ]),
            ),
            relations: {},
            storage: {
              table,
              namespaceId: namespace,
              fields: Object.fromEntries(
                Object.keys(columns).map((column) => [column, { column }]),
              ),
            },
          },
        ]),
      ),
    }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

const statement = (
  kind: 'backfill' | 'convert',
  model: string,
  field: string,
): ResolvedMigrationStatement => ({
  kind,
  entity: 'field',
  field: { namespaceId: asNamespaceId(UNBOUND_NAMESPACE_ID), model, field },
});

function plan(
  before: Tables,
  after: Tables,
  statements: readonly ResolvedMigrationStatement[],
  { namespace = 'public', droppedExtension }: Options = {},
) {
  const from = contract('a'.repeat(64), before, namespace, droppedExtension);
  const result = createPostgresMigrationPlanner(stubLowerer).plan({
    contract: contract('b'.repeat(64), after, namespace),
    schema: postgresContractToSchema(from, postgresTypeComponents),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
    fromContract: from,
    origin: planOriginOf(from),
    statements,
    frameworkComponents: postgresTypeComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  const source = result.plan.renderTypeScript('@prisma/orm-postgres/migration');
  return {
    steps: stepsOf(source),
    notices: (result.warnings ?? []).map(({ kind, summary, why }) => ({ kind, summary, why })),
  };
}

/** Each operation of a rendered migration: its method, then the names it is given. */
function stepsOf(source: string): readonly string[] {
  return source
    .split(/\n(?= {6}this\.)/)
    .slice(1)
    .map((block) => {
      const method = /this\.(\w+)/.exec(block)?.[1];
      const names = [
        'table',
        'typeName',
        'constraint',
        'index',
        'extension',
        'policy',
        'name',
      ].flatMap((key) => new RegExp(`\\b${key}: ['"]([^'"]+)['"]`).exec(block)?.[1] ?? []);
      const column = /\bcolumn: (?:col\()?['"]([^'"]+)['"]/.exec(block)?.[1];
      return [method, ...names, ...(column === undefined ? [] : [column])].join(' ');
    });
}

const user = { columns: { id: 'int4' } } as const;
const userWithNick = { columns: { id: 'int4', nick: 'text' } } as const;
const userWithName = { columns: { id: 'int4', name: 'text' } } as const;
const noteOfUser = {
  columns: { id: 'int4', userId: 'int4' },
  references: { column: 'userId', table: 'user', to: 'id' },
} as const;
const noteOfCode = {
  columns: { id: 'int4', code: 'text' },
  references: { column: 'code', table: 'user', to: 'code' },
} as const;
const backfillName = [statement('backfill', 'user', 'name')];
const nameSteps = ['addColumn user name', 'dataTransform user name', 'setNotNull user name'];
const OTHERWISE = 'If the new values come from elsewhere, there is nothing to do.';

/** What is dropped first, and the reason the warning gives for it. */
function dropsFirst(planned: ReturnType<typeof plan>) {
  const step = planned.steps.indexOf('dataTransform user name');
  return {
    before: planned.steps.slice(0, step).filter((label) => label.startsWith('drop')),
    after: planned.steps.slice(step).filter((label) => label.startsWith('drop')),
    kinds: planned.notices.map(({ kind }) => kind),
    reason: planned.notices[0]?.why?.split(' Keep ')[0],
  };
}

describe('Postgres planner, drops in a plan with a --backfill', () => {
  it('drops a column after the backfill, and says when that matters', () => {
    expect(plan({ user: userWithNick }, { user: userWithName }, backfillName)).toEqual({
      steps: [...nameSteps, 'dropColumn user nick'],
      notices: [
        {
          kind: 'MIGRATION.DROP_AFTER_BACKFILL',
          summary:
            'If the new values come from column "nick" of "user", prefer two migrations: this plan drops it right after the backfill.',
          why: `A running version of the app may still use it, and in this migration only raw SQL can read it, because the query builder is built over the end contract. Keep it in the contract while one migration adds and fills the new field, and remove it in a later one. ${OTHERWISE}`,
        },
      ],
    });
  });

  it('drops a table, a column, its enum type and a policy after the backfill', () => {
    const planned = plan(
      {
        user: { columns: { id: 'int4', state: 'status' }, policy: true },
        note: noteOfUser,
      },
      { user: userWithName },
      backfillName,
    );
    expect(planned.steps).toEqual([
      ...nameSteps,
      'dropRlsPolicy user user_readers',
      'dropTable note',
      'dropColumn user state',
      'dropNativeEnumType status',
      'disableRowLevelSecurity user',
    ]);
    expect(planned.notices.map(({ summary }) => summary)).toEqual([
      'If the new values come from table "note" or column "state" of "user", prefer two migrations: this plan drops them right after the backfill.',
    ]);
  });

  it.each([
    ['a named schema', 'billing', 'column "nick" of "billing"."user"'],
    ['the unbound namespace', UNBOUND_NAMESPACE_ID, 'column "nick" of "user"'],
  ])('orders and names the drops of %s', (_name, namespace, dropped) => {
    const planned = plan({ user: userWithNick }, { user: userWithName }, backfillName, {
      namespace,
    });
    expect(planned.steps).toEqual([...nameSteps, 'dropColumn user nick']);
    expect(planned.notices[0]?.summary).toContain(`come from ${dropped}, prefer`);
  });

  it('keeps the order, with no warning, when nothing is backfilled', () => {
    expect(plan({ user: userWithNick }, { user: userWithName }, [])).toEqual({
      steps: ['dropColumn user nick', 'addColumnWithTemporaryDefault user name'],
      notices: [],
    });
  });

  it('keeps the order, with no warning, when the only step to fill in is a conversion', () => {
    expect(
      plan(
        { user: { columns: { id: 'int4', age: 'text', unit: 'text' } } },
        { user: { columns: { id: 'int4', age: 'int4' } } },
        [statement('convert', 'user', 'age')],
      ),
    ).toEqual({ steps: ['dropColumn user unit', 'alterColumnType user age'], notices: [] });
  });

  it.each<[string, TableSpec, Tables, string]>([
    ['an index', { ...user, index: 'item' }, { item: user }, 'item'],
    ['a unique constraint', { ...user, unique: 'id' }, { entry_id_key: user }, 'entry_id_key'],
    [
      'a primary key',
      { ...user, primaryKeyName: 'shared_pkey' },
      { item: { ...user, primaryKeyName: 'shared_pkey' } },
      'shared_pkey',
    ],
    ['an unnamed primary key', user, { entry_pkey: user }, 'entry_pkey'],
    ['a table', user, { item: { ...user, primaryKeyName: 'entry' } }, 'entry'],
  ])(
    'keeps every drop first when a new table takes the name of %s',
    (_name, entry, created, name) => {
      const planned = plan(
        { user: userWithNick, entry },
        { user: userWithName, ...created },
        backfillName,
      );
      expect(dropsFirst(planned)).toEqual({
        before: ['dropTable entry', 'dropColumn user nick'],
        after: [],
        kinds: ['MIGRATION.DROP_BEFORE_BACKFILL'],
        reason: `The drops come first because they free the name "${name}", which new table "${Object.keys(created)[0]}" uses.`,
      });
    },
  );

  it('keeps every drop first when a new table takes the name of a dropped enum type', () => {
    expect(
      plan(
        { user: { columns: { id: 'int4', state: 'status' } } },
        { user: userWithName, status: user },
        backfillName,
      ),
    ).toEqual({
      steps: [
        'dropColumn user state',
        'dropNativeEnumType status',
        'createTable status',
        ...nameSteps,
      ],
      notices: [
        {
          kind: 'MIGRATION.DROP_BEFORE_BACKFILL',
          summary:
            'If the new values come from column "state" of "user", use two migrations: this plan drops it before the backfill, which cannot read it.',
          why: `The drops come first because they free the name "status", which new table "status" uses. Keep what the values come from in the contract while one migration adds and fills the new field, and make the other changes in a later one. ${OTHERWISE}`,
        },
      ],
    });
  });

  it('keeps every drop first when the plan drops an extension', () => {
    expect(
      dropsFirst(
        plan({ user: userWithNick }, { user: userWithName }, backfillName, {
          droppedExtension: 'vector',
        }),
      ),
    ).toEqual({
      before: ['dropColumn user nick', 'dropExtension vector'],
      after: [],
      kinds: ['MIGRATION.DROP_BEFORE_BACKFILL'],
      reason:
        'The drops come first because the plan also drops extension "vector", which may free names that later steps use.',
    });
  });

  it('keeps every drop first when a dropped table references a unique index the plan drops', () => {
    expect(
      dropsFirst(
        plan(
          {
            user: { columns: { id: 'int4', code: 'text' }, uniqueIndex: 'code' },
            note: noteOfCode,
          },
          { user: { columns: { id: 'int4', code: 'text', name: 'text' } } },
          backfillName,
        ),
      ),
    ).toEqual({
      before: ['dropTable note', 'dropIndex user user_code_uidx'],
      after: [],
      kinds: ['MIGRATION.DROP_BEFORE_BACKFILL'],
      reason:
        'The drops come first because table "note" has a foreign key that blocks a change this plan makes to "user".',
    });
  });

  it('keeps every drop first when a dropped table references a unique constraint the plan drops', () => {
    const { kinds, after } = dropsFirst(
      plan(
        { user: { columns: { id: 'int4', code: 'text' }, unique: 'code' }, note: noteOfCode },
        { user: { columns: { id: 'int4', code: 'text', name: 'text' } } },
        backfillName,
      ),
    );
    expect({ kinds, after }).toEqual({ kinds: ['MIGRATION.DROP_BEFORE_BACKFILL'], after: [] });
  });

  it('keeps every drop first when a dropped table references a column --convert changes', () => {
    expect(
      plan(
        {
          user: { columns: { id: 'text' } },
          note: { ...noteOfUser, columns: { id: 'int4', userId: 'text' } },
        },
        { user: userWithName },
        [statement('convert', 'user', 'id'), ...backfillName],
      ).steps,
    ).toEqual(['dropTable note', ...nameSteps, 'alterColumnType user id']);
  });

  it('lets drops wait when a dropped table references a key the plan keeps', () => {
    expect(
      plan(
        { user: { ...user, index: 'user_id_idx' }, note: noteOfUser },
        { user: userWithName },
        backfillName,
      ).steps,
    ).toEqual(['dropIndex user user_id_idx', ...nameSteps, 'dropTable note']);
  });
});
