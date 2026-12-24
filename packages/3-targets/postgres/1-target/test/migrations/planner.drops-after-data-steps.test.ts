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
  /** A foreign key from the table's column to a column of another table. */
  readonly references?: { readonly column: string; readonly table: string; readonly to: string };
}

type Tables = Readonly<Record<string, TableSpec>>;

function storageTable(name: string, spec: TableSpec): StorageTable {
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
                namespaceId: asNamespaceId('public'),
                tableName: name,
                columns: [references.column],
              },
              target: {
                namespaceId: asNamespaceId('public'),
                tableName: references.table,
                columns: [references.to],
              },
            },
          ],
    uniques: spec.unique === undefined ? [] : [{ columns: [spec.unique] }],
    indexes: [],
  });
}

/** A model per table, named as the table, each field stored in the column of the same name. */
function contract(seed: string, tables: Tables): Contract<SqlStorage> {
  const specs = Object.entries(tables);
  const usesEnum = specs.some(([, { columns }]) => Object.values(columns).includes('status'));
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash(seed),
    storage: new SqlStorage({
      storageHash: coreHash(seed),
      namespaces: {
        public: new PostgresSchema({
          id: 'public',
          entries: {
            table: Object.fromEntries(
              specs.map(([table, spec]) => [table, storageTable(table, spec)]),
            ),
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
              namespaceId: 'public',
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

function plan(before: Tables, after: Tables, statements: readonly ResolvedMigrationStatement[]) {
  const from = contract('a'.repeat(64), before);
  const result = createPostgresMigrationPlanner(stubLowerer).plan({
    contract: contract('b'.repeat(64), after),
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
    notices: (result.warnings ?? []).map(({ kind, summary }) => `${kind}: ${summary}`),
  };
}

/** Each operation of a rendered migration: its method, then the names it is given. */
function stepsOf(source: string): readonly string[] {
  return source
    .split(/\n(?= {6}this\.)/)
    .slice(1)
    .map((block) => {
      const method = /this\.(\w+)/.exec(block)?.[1];
      const names = ['table', 'typeName', 'constraint', 'name'].flatMap(
        (key) => new RegExp(`\\b${key}: ['"]([^'"]+)['"]`).exec(block)?.[1] ?? [],
      );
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
const backfillName = [statement('backfill', 'user', 'name')];
const nameSteps = ['addColumn user name', 'dataTransform user name', 'setNotNull user name'];

describe('Postgres planner, drops in a plan with a step the user fills in', () => {
  it('drops a column after the backfill, and says so', () => {
    expect(plan({ user: userWithNick }, { user: userWithName }, backfillName)).toEqual({
      steps: [...nameSteps, 'dropColumn user nick'],
      notices: [
        'MIGRATION.DROP_AFTER_DATA_STEP: This plan drops column "nick" of "user" after the step you fill in.',
      ],
    });
  });

  it('keeps drops first, with no notice, when the user fills in no step', () => {
    const { steps, notices } = plan({ user: userWithNick }, { user: userWithName }, []);
    expect({ first: steps[0], count: steps.length, notices }).toEqual({
      first: 'dropColumn user nick',
      count: 2,
      notices: [],
    });
  });

  it('drops a column after a conversion that can read it, with no notice', () => {
    expect(
      plan(
        { user: { columns: { id: 'int4', age: 'text', unit: 'text' } } },
        { user: { columns: { id: 'int4', age: 'int4' } } },
        [statement('convert', 'user', 'age')],
      ),
    ).toEqual({ steps: ['alterColumnType user age', 'dropColumn user unit'], notices: [] });
  });

  it('drops an enum type after the backfill and the column that uses it', () => {
    expect(
      plan(
        { user: { columns: { id: 'int4', state: 'status' } } },
        { user: userWithName },
        backfillName,
      ).steps,
    ).toEqual([...nameSteps, 'dropColumn user state', 'dropNativeEnumType status']);
  });

  it('drops a unique constraint early, and before it the foreign key a waiting table has on it', () => {
    expect(
      plan(
        {
          user: { columns: { id: 'int4', code: 'text' }, unique: 'code' },
          note: {
            columns: { id: 'int4', code: 'text' },
            references: { column: 'code', table: 'user', to: 'code' },
          },
        },
        { user: { columns: { id: 'int4', code: 'text', name: 'text' } } },
        backfillName,
      ).steps,
    ).toEqual([
      'dropConstraint note note_code_fkey',
      'dropConstraint user user_code_key',
      ...nameSteps,
      'dropTable note',
    ]);
  });

  it('leaves a foreign key that blocks nothing to the drop of its table', () => {
    expect(plan({ user, note: noteOfUser }, { user: userWithName }, backfillName).steps).toEqual([
      ...nameSteps,
      'dropTable note',
    ]);
  });

  it('drops the foreign key of a waiting table before the column it references is converted', () => {
    expect(
      plan(
        {
          user: { columns: { id: 'text' } },
          note: { ...noteOfUser, columns: { id: 'int4', userId: 'text' } },
        },
        { user },
        [statement('convert', 'user', 'id')],
      ).steps,
    ).toEqual([
      'dropConstraint note note_userId_fkey',
      'alterColumnType user id',
      'dropTable note',
    ]);
  });

  it('drops first a table whose key name a new table takes, says so, and lets other drops wait', () => {
    expect(
      plan(
        {
          user: userWithNick,
          entry: { columns: { id: 'int4' }, primaryKeyName: 'shared_pkey' },
          note: {
            columns: { id: 'int4', entryId: 'int4' },
            references: { column: 'entryId', table: 'entry', to: 'id' },
          },
        },
        {
          user: userWithName,
          item: { columns: { id: 'int4' }, primaryKeyName: 'shared_pkey' },
        },
        backfillName,
      ),
    ).toEqual({
      steps: [
        'dropConstraint note note_entryId_fkey',
        'dropTable entry',
        'createTable item shared_pkey',
        ...nameSteps,
        'dropTable note',
        'dropColumn user nick',
      ],
      notices: [
        'MIGRATION.DROP_BEFORE_DATA_STEP: This plan drops table "entry" before the step you fill in, so the step cannot read it.',
        'MIGRATION.DROP_AFTER_DATA_STEP: This plan drops table "note", column "nick" of "user" after the step you fill in.',
      ],
    });
  });

  it('drops first an enum type whose name a new table takes, with the column that uses it', () => {
    expect(
      plan(
        { user: { columns: { id: 'int4', state: 'status' } } },
        { user: userWithName, status: { columns: { id: 'int4' } } },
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
        'MIGRATION.DROP_BEFORE_DATA_STEP: This plan drops column "state" of "user" before the step you fill in, so the step cannot read it.',
      ],
    });
  });
});
