import {
  asNamespaceId,
  type Contract,
  type ContractModelBase,
  coreHash,
  profileHash,
} from '@internal/contract/types';
import {
  APP_SPACE_ID,
  planOriginOf,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { type ReferentialAction, SqlStorage, StorageTable } from '@internal/sql-contract/types';
import { applicationDomainOf, workspaceMigrationModule } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { sqliteContractToSchema } from '../../src/core/migrations/diff-database-schema';
import { createSqliteMigrationPlanner } from '../../src/core/migrations/planner';
import { sqliteCreateNamespace } from '../../src/core/sqlite-unbound-database';
import { sqliteTestComponents, sqliteTestTypes } from '../sqlite-test-types';
import { stubLowerer } from './rename-table-fixtures';

const ALL_CLASSES = { allowedOperationClasses: ['additive', 'widening', 'destructive'] as const };
const NS = asNamespaceId(UNBOUND_NAMESPACE_ID);

interface ModelSpec {
  readonly table: string;
  /** Field name to column name, besides `id`; a column whose name ends in `?` takes NULL. */
  readonly fields: Readonly<Record<string, string>>;
  /** Index name to its columns. */
  readonly indexes?: Readonly<Record<string, readonly string[]>>;
  readonly uniques?: readonly (readonly string[])[];
  /** Column to the table whose `id` it references, and what a deleted row does to it. */
  readonly references?: Readonly<
    Record<string, { readonly table: string; readonly onDelete: ReferentialAction }>
  >;
  /** The model this one is a variant of, discriminated by the base model's `type` field. */
  readonly base?: string;
}

/** Each table, as one spec holding the fields, indexes, uniques and references of every model stored in it. */
function tablesOf(models: Readonly<Record<string, ModelSpec>>): readonly ModelSpec[] {
  return [...new Set(Object.values(models).map(({ table }) => table))].map((table) => {
    const specs = Object.values(models).filter((spec) => spec.table === table);
    return {
      table,
      fields: Object.assign({}, ...specs.map(({ fields }) => fields)),
      indexes: Object.assign({}, ...specs.map(({ indexes }) => indexes)),
      uniques: specs.flatMap(({ uniques = [] }) => uniques),
      references: Object.assign({}, ...specs.map(({ references }) => references)),
    };
  });
}

/** One model per entry, each in its table with an `id` primary key and a text column per field. */
function contractOf(
  seed: string,
  models: Readonly<Record<string, ModelSpec>>,
): Contract<SqlStorage> {
  const columnsOf = (spec: ModelSpec) =>
    Object.entries({ id: 'id', ...spec.fields }).map(([field, written]) => ({
      field,
      column: written.replace(/\?$/, ''),
      nullable: written.endsWith('?'),
    }));
  const model = (name: string, spec: ModelSpec): ContractModelBase => {
    const variants = Object.entries(models).filter(([, candidate]) => candidate.base === name);
    return {
      fields: Object.fromEntries(
        columnsOf(spec).map(({ field, nullable }) => [
          field,
          { nullable, type: { kind: 'scalar', codecId: 'sqlite/text@1' } },
        ]),
      ),
      relations: {},
      ...(spec.base === undefined ? {} : { base: { namespace: NS, model: spec.base } }),
      ...(variants.length === 0
        ? {}
        : {
            discriminator: { field: 'type' },
            variants: Object.fromEntries(
              variants.map(([variant]) => [
                variant.toLowerCase(),
                { namespace: NS, model: variant },
              ]),
            ),
          }),
      storage: {
        table: spec.table,
        namespaceId: UNBOUND_NAMESPACE_ID,
        fields: Object.fromEntries(columnsOf(spec).map(({ field, column }) => [field, { column }])),
      },
    };
  };
  return {
    target: 'sqlite',
    targetFamily: 'sql',
    profileHash: profileHash(seed),
    storage: new SqlStorage({
      storageHash: coreHash(seed),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            table: Object.fromEntries(
              tablesOf(models).map((spec) => [
                spec.table,
                new StorageTable({
                  columns: Object.fromEntries(
                    columnsOf(spec).map(({ column, nullable }) => [
                      column,
                      { dataType: 'sqlite/text', codecId: 'sqlite/text@1', nullable },
                    ]),
                  ),
                  primaryKey: { columns: ['id'] },
                  uniques: (spec.uniques ?? []).map((columns) => ({ columns })),
                  indexes: Object.entries(spec.indexes ?? {}).map(([name, columns]) => ({
                    columns,
                    naming: { kind: 'exact', name },
                    where: undefined,
                    unique: false,
                    type: undefined,
                    options: undefined,
                  })),
                  foreignKeys: Object.entries(spec.references ?? {}).map(
                    ([column, { table, onDelete }]) => ({
                      source: {
                        namespaceId: UNBOUND_NAMESPACE_ID,
                        tableName: spec.table,
                        columns: [column],
                      },
                      target: {
                        namespaceId: UNBOUND_NAMESPACE_ID,
                        tableName: table,
                        columns: ['id'],
                      },
                      onDelete,
                    }),
                  ),
                }),
              ]),
            ),
          },
        }),
      },
    }),
    roots: {},
    domain: applicationDomainOf({
      models: Object.fromEntries(
        Object.entries(models).map(([name, spec]) => [name, model(name, spec)]),
      ),
    }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

function planResult(
  from: Contract<SqlStorage>,
  to: Contract<SqlStorage>,
  statements: readonly ResolvedMigrationStatement[] = [],
) {
  return createSqliteMigrationPlanner(stubLowerer).plan({
    contract: to,
    schema: sqliteContractToSchema(from, sqliteTestTypes),
    policy: ALL_CLASSES,
    fromContract: from,
    origin: planOriginOf(from),
    statements,
    frameworkComponents: sqliteTestComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
}

function plan(
  from: Contract<SqlStorage>,
  to: Contract<SqlStorage>,
  statements: readonly ResolvedMigrationStatement[] = [],
) {
  const result = planResult(from, to, statements);
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  return result;
}

async function labelsOf(result: ReturnType<typeof plan>): Promise<readonly string[]> {
  return (await Promise.all(result.plan.operations)).map((op) => op.label);
}

function questions(result: ReturnType<typeof plan>) {
  return result.dataLoss.map(({ operationIndex, subject, label }) => ({
    operationIndex,
    subject,
    label,
  }));
}

const account = { Account: { table: 'accounts', fields: { name: 'name' } } };
const person = { Person: { table: 'accounts', fields: { name: 'name' } } };
const nick = { kind: 'field', namespaceId: NS, model: 'User', field: 'nick' };

describe('SQLite planner, a new model stored in the table of a model the change removes', () => {
  it('deletes every row of the table first, and asks about the removed model', async () => {
    const result = plan(
      contractOf('a'.repeat(64), account),
      contractOf('b'.repeat(64), {
        Person: { table: 'accounts', fields: { name: 'name', age: 'age?' } },
      }),
    );
    expect(await labelsOf(result)).toEqual([
      'Delete every row of "accounts"',
      'Add column age on accounts',
    ]);
    expect(result.dataLoss).toEqual([
      {
        operationIndex: 0,
        subject: { kind: 'model', namespaceId: NS, model: 'Account' },
        loss: 'drop',
        label: 'Delete every row of "accounts"',
      },
    ]);
    expect(result.plan.renderTypeScript(workspaceMigrationModule.sqlite)).toContain(
      'this.deleteEveryRow({ table: "accounts" })',
    );
  });

  it('keeps the rows when a rename statement pairs the two models', async () => {
    const result = plan(contractOf('from', account), contractOf('to', person), [
      {
        kind: 'rename',
        entity: 'model',
        from: { namespaceId: NS, model: 'Account' },
        to: { namespaceId: NS, model: 'Person' },
      },
    ]);
    expect(await labelsOf(result)).toEqual([]);
    expect(result.dataLoss).toEqual([]);
  });

  it('deletes the rows of a removed variant stored in a table of its own, and asks about the variant', async () => {
    const result = plan(
      contractOf('from', {
        Task: { table: 'tasks', fields: { type: 'type' } },
        Feature: { table: 'features', base: 'Task', fields: {} },
        Bug: {
          table: 'bugs',
          base: 'Task',
          fields: { severity: 'severity' },
          references: { id: { table: 'tasks', onDelete: 'cascade' } },
        },
      }),
      contractOf('to', {
        Task: { table: 'tasks', fields: { type: 'type' } },
        Feature: { table: 'features', base: 'Task', fields: {} },
        Defect: { table: 'bugs', fields: { severity: 'severity' } },
      }),
    );
    const bug = { kind: 'model', namespaceId: NS, model: 'Bug' };
    const deleteVariantRows = 'Delete the rows of "tasks" that hold value "bug" in column "type"';
    expect(await labelsOf(result)).toEqual([
      'Delete every row of "bugs"',
      'Recreate table bugs',
      deleteVariantRows,
    ]);
    expect(result.dataLoss).toEqual([
      { operationIndex: 0, subject: bug, loss: 'drop', label: 'Delete every row of "bugs"' },
      { operationIndex: 2, subject: bug, loss: 'drop', label: deleteVariantRows },
    ]);
  });

  it('refuses a rename of the removed variant to the new model, which is not a variant', () => {
    const rename: ResolvedMigrationStatement = {
      kind: 'rename',
      entity: 'model',
      from: { namespaceId: NS, model: 'Bug' },
      to: { namespaceId: NS, model: 'Defect' },
    };
    const result = planResult(
      contractOf('from', {
        Task: { table: 'tasks', fields: { type: 'type' } },
        Feature: { table: 'features', base: 'Task', fields: {} },
        Bug: {
          table: 'bugs',
          base: 'Task',
          fields: { severity: 'severity' },
          references: { id: { table: 'tasks', onDelete: 'cascade' } },
        },
      }),
      contractOf('to', {
        Task: { table: 'tasks', fields: { type: 'type' } },
        Feature: { table: 'features', base: 'Task', fields: {} },
        Defect: { table: 'bugs', fields: { severity: 'severity' } },
      }),
      [rename],
    );
    expect(result.kind === 'failure' ? result.conflicts : []).toMatchObject([
      {
        kind: 'statementRefused',
        summary:
          'Cannot rename variant "Bug" to "Defect": "Defect" is not a variant, and the rows of "Bug" in its base table "tasks" would keep value "bug" in column "type", which no variant then has',
        refusedStatement: rename,
      },
    ]);
  });
});

describe('SQLite planner, a new field stored in the column of a field the change removes', () => {
  it('drops the column in place and adds it as new, and asks about the removed field at the drop', async () => {
    const result = plan(
      contractOf('a'.repeat(64), { User: { table: 'users', fields: { nick: 'n' } } }),
      contractOf('b'.repeat(64), { User: { table: 'users', fields: { alias: 'n?' } } }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop column "n" from "users"',
      'Add column n on users',
    ]);
    expect(questions(result)).toEqual([
      { operationIndex: 0, subject: nick, label: 'Drop column "n" from "users"' },
    ]);
    expect(result.plan.renderTypeScript(workspaceMigrationModule.sqlite)).not.toContain(
      'renameColumn',
    );
  });

  it('asks at the drop, not at the rebuild that adds a required new column', async () => {
    const result = plan(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n' } } }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n' } } }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop column "n" from "users"',
      'Recreate table users',
    ]);
    expect(questions(result)).toEqual([
      { operationIndex: 0, subject: nick, label: 'Drop column "n" from "users"' },
    ]);
  });

  it('rebuilds the table without a column that has an index, and creates the index on the new column', async () => {
    const result = plan(
      contractOf('from', {
        User: { table: 'users', fields: { nick: 'n' }, indexes: { users_n_idx: ['n'] } },
      }),
      contractOf('to', {
        User: { table: 'users', fields: { alias: 'n?' }, indexes: { users_n_idx: ['n'] } },
      }),
    );
    const labels = await labelsOf(result);
    expect(labels[0]).toBe('Recreate table users without column n');
    expect(labels).toContain('Create index users_n_idx on users');
    expect(questions(result)).toEqual([
      { operationIndex: 0, subject: nick, label: 'Recreate table users without column n' },
    ]);
  });

  it('rebuilds the table without a column that has a unique constraint', async () => {
    const result = plan(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n' }, uniques: [['n']] } }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n?' }, uniques: [['n']] } }),
    );
    expect((await labelsOf(result))[0]).toBe('Recreate table users without column n');
    expect(questions(result)).toEqual([
      { operationIndex: 0, subject: nick, label: 'Recreate table users without column n' },
    ]);
  });

  it('labels the rebuild that drops the column apart from a rebuild that adds columns, and asks at the first', async () => {
    const result = plan(
      contractOf('a'.repeat(64), {
        User: { table: 'users', fields: { nick: 'n' }, indexes: { users_n_idx: ['n'] } },
      }),
      contractOf('b'.repeat(64), {
        User: {
          table: 'users',
          fields: { alias: 'n', age: 'age' },
          indexes: { users_n_idx: ['n'] },
        },
      }),
    );
    const labels = await labelsOf(result);
    expect(labels.slice(0, 2)).toEqual([
      'Recreate table users without column n',
      'Recreate table users',
    ]);
    expect(questions(result)).toEqual([
      { operationIndex: 0, subject: nick, label: 'Recreate table users without column n' },
    ]);
    expect(result.plan.renderTypeScript(workspaceMigrationModule.sqlite)).toContain(
      'label: "Recreate table users without column n"',
    );
  });
});
