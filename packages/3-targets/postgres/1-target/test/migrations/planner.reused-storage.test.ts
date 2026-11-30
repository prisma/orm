import {
  asNamespaceId,
  type Contract,
  type ContractModelBase,
  type ControlPolicy,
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
import { createPostgresMigrationPlanner } from '../../src/core/migrations/planner';
import { postgresContractToSchema } from '../../src/core/migrations/postgres-contract-to-schema';
import { PostgresRlsEnablement } from '../../src/core/postgres-rls-enablement';
import { PostgresRlsPolicy } from '../../src/core/postgres-rls-policy';
import { postgresCreateNamespace } from '../../src/core/postgres-schema';
import { postgresTypeComponents } from '../postgres-type-lookups';
import { stubLowerer } from './rename-table-fixtures';

const ALL_CLASSES = { allowedOperationClasses: ['additive', 'widening', 'destructive'] as const };
const NS = asNamespaceId(UNBOUND_NAMESPACE_ID);

interface ModelSpec {
  readonly table: string;
  /** Field name to column name, besides `id`; a column whose name ends in `?` takes NULL. */
  readonly fields: Readonly<Record<string, string>>;
  /** Index name to its columns. */
  readonly indexes?: Readonly<Record<string, readonly string[]>>;
  /** Expression index name to its expression. */
  readonly expressionIndexes?: Readonly<Record<string, string>>;
  /** Index name to the predicate of a partial index on `id`. */
  readonly partialIndexes?: Readonly<Record<string, string>>;
  /** Check name to its expression. */
  readonly checks?: Readonly<Record<string, string>>;
  readonly uniques?: readonly (readonly string[])[];
  /** Column to the table whose `id` it references, and what a deleted row does to it. */
  readonly references?: Readonly<
    Record<string, { readonly table: string; readonly onDelete: ReferentialAction }>
  >;
  /** The model this one is a variant of, discriminated by the base model's `type` field. */
  readonly base?: string;
  /** Row-level security policy name to its USING expression; the table enables row-level security. */
  readonly policies?: Readonly<Record<string, string>>;
  readonly control?: ControlPolicy;
}

const codecOf = (column: string) => (column === 'type' ? 'pg/text' : 'pg/int4');

/** Each table, as one spec holding the fields, indexes, uniques and references of every model stored in it. */
function tablesOf(models: Readonly<Record<string, ModelSpec>>): readonly ModelSpec[] {
  return [...new Set(Object.values(models).map(({ table }) => table))].map((table) => {
    const specs = Object.values(models).filter((spec) => spec.table === table);
    return {
      table,
      fields: Object.assign({}, ...specs.map(({ fields }) => fields)),
      indexes: Object.assign({}, ...specs.map(({ indexes }) => indexes)),
      expressionIndexes: Object.assign(
        {},
        ...specs.map(({ expressionIndexes }) => expressionIndexes),
      ),
      partialIndexes: Object.assign({}, ...specs.map(({ partialIndexes }) => partialIndexes)),
      checks: Object.assign({}, ...specs.map(({ checks }) => checks)),
      uniques: specs.flatMap(({ uniques = [] }) => uniques),
      references: Object.assign({}, ...specs.map(({ references }) => references)),
      policies: Object.assign({}, ...specs.map(({ policies }) => policies)),
      ...Object.assign(
        {},
        ...specs.map(({ control }) => (control === undefined ? {} : { control })),
      ),
    };
  });
}

/** One model per entry, each in its table with an `id` primary key and an int4 column per field, but a text `type` column. */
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
  const variantsOf = (base: string) =>
    Object.entries(models).filter(([, spec]) => spec.base === base);
  const model = (name: string, spec: ModelSpec): ContractModelBase => {
    const variants = variantsOf(name);
    return {
      fields: Object.fromEntries(
        columnsOf(spec).map(({ field, column, nullable }) => [
          field,
          { nullable, type: { kind: 'scalar', codecId: `${codecOf(column)}@1` } },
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
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash(seed),
    storage: new SqlStorage({
      storageHash: coreHash(seed),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: postgresCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            table: Object.fromEntries(
              tablesOf(models).map((spec) => [
                spec.table,
                new StorageTable({
                  columns: Object.fromEntries(
                    columnsOf(spec).map(({ column, nullable }) => [
                      column,
                      { dataType: codecOf(column), codecId: `${codecOf(column)}@1`, nullable },
                    ]),
                  ),
                  primaryKey: { columns: ['id'] },
                  ...(spec.control === undefined ? {} : { control: spec.control }),
                  uniques: (spec.uniques ?? []).map((columns) => ({ columns })),
                  indexes: [
                    ...Object.entries(spec.indexes ?? {}).map(([name, columns]) => ({
                      columns,
                      naming: { kind: 'exact' as const, name },
                      where: undefined,
                      unique: false,
                      type: undefined,
                      options: undefined,
                    })),
                    ...Object.entries(spec.expressionIndexes ?? {}).map(([name, expression]) => ({
                      expression,
                      naming: { kind: 'exact' as const, name },
                      where: undefined,
                      unique: false,
                      type: undefined,
                      options: undefined,
                    })),
                    ...Object.entries(spec.partialIndexes ?? {}).map(([name, where]) => ({
                      columns: ['id'],
                      naming: { kind: 'exact' as const, name },
                      where,
                      unique: false,
                      type: undefined,
                      options: undefined,
                    })),
                  ],
                  checks: Object.entries(spec.checks ?? {}).map(([name, expression]) => ({
                    naming: { kind: 'exact' as const, name },
                    expression,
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
            policy: Object.fromEntries(
              tablesOf(models).flatMap((spec) =>
                Object.entries(spec.policies ?? {}).map(([name, using]) => [
                  name,
                  new PostgresRlsPolicy({
                    naming: { kind: 'exact', name },
                    tableName: spec.table,
                    namespaceId: UNBOUND_NAMESPACE_ID,
                    operation: 'select',
                    roles: ['authenticated'],
                    using,
                    withCheck: undefined,
                    permissive: true,
                  }),
                ]),
              ),
            ),
            rls: Object.fromEntries(
              tablesOf(models)
                .filter((spec) => Object.keys(spec.policies ?? {}).length > 0)
                .map((spec) => [
                  spec.table,
                  new PostgresRlsEnablement({
                    tableName: spec.table,
                    namespaceId: UNBOUND_NAMESPACE_ID,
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
    requiredCapabilities: {},
    extensions: {},
    meta: {},
  };
}

function planResult(
  from: Contract<SqlStorage>,
  to: Contract<SqlStorage>,
  statements: readonly ResolvedMigrationStatement[] = [],
  database: Contract<SqlStorage> = from,
) {
  return createPostgresMigrationPlanner(stubLowerer).plan({
    contract: to,
    schema: postgresContractToSchema(database, postgresTypeComponents),
    policy: ALL_CLASSES,
    fromContract: from,
    origin: planOriginOf(from),
    statements,
    frameworkComponents: postgresTypeComponents,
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

const account = { Account: { table: 'accounts', fields: { name: 'name' } } };
const person = { Person: { table: 'accounts', fields: { name: 'name' } } };
const nick = { kind: 'field', namespaceId: NS, model: 'User', field: 'nick' };

describe('Postgres planner, a new model stored in the table of a model the change removes', () => {
  it('deletes every row of the table before the diff changes it, and asks about the removed model', async () => {
    const result = plan(
      contractOf('a'.repeat(64), account),
      contractOf('b'.repeat(64), {
        Person: { table: 'accounts', fields: { name: 'name', age: 'age?' } },
      }),
    );
    expect(await labelsOf(result)).toEqual([
      'Delete every row of "accounts"',
      'Add column "age" to "accounts"',
    ]);
    expect(result.dataLoss).toEqual([
      {
        operationIndex: 0,
        subject: { kind: 'model', namespaceId: NS, model: 'Account' },
        loss: 'drop',
        label: 'Delete every row of "accounts"',
      },
    ]);
    expect(result.plan.renderTypeScript(workspaceMigrationModule.postgres)).toContain(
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

  it('names the tables whose rows the deletion also deletes through a cascading foreign key', () => {
    const order = {
      Order: {
        table: 'orders',
        fields: { accountId: 'account_id' },
        references: { account_id: { table: 'accounts', onDelete: 'cascade' as const } },
      },
    };
    const result = plan(
      contractOf('from', { ...account, ...order }),
      contractOf('to', { ...person, ...order }),
    );
    expect(result.dataLoss).toEqual([
      {
        operationIndex: 0,
        subject: { kind: 'model', namespaceId: NS, model: 'Account' },
        loss: 'drop',
        label: 'Delete every row of "accounts"',
        keepDataAdvice:
          'Deleting these rows also deletes the rows of "orders" that reference them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at these rows.',
      },
    ]);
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
      'Drop constraint "bugs_id_fkey" on "bugs"',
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

  it("names the tables that the deletion of a removed variant's rows acts on through their foreign keys", async () => {
    const task = { Task: { table: 'tasks', fields: { type: 'type' } } };
    const others = {
      Comment: {
        table: 'comments',
        fields: { taskId: 'task_id' },
        references: { task_id: { table: 'tasks', onDelete: 'cascade' as const } },
      },
      Link: {
        table: 'links',
        fields: { taskId: 'task_id?' },
        references: { task_id: { table: 'tasks', onDelete: 'setNull' as const } },
      },
      Note: {
        table: 'notes',
        fields: { taskId: 'task_id' },
        references: { task_id: { table: 'tasks', onDelete: 'restrict' as const } },
      },
      Feature: { table: 'tasks', base: 'Task', fields: {} },
    };
    const result = plan(
      contractOf('from', { ...task, ...others, Bug: { table: 'tasks', base: 'Task', fields: {} } }),
      contractOf('to', { ...task, ...others }),
    );
    expect(result.dataLoss.map(({ keepDataAdvice }) => keepDataAdvice)).toEqual([
      'Deleting these rows also deletes the rows of "comments" that reference them, sets the reference to NULL in the rows of "links" that reference them and fails the delete if a row of "notes" references them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at these rows.',
    ]);
  });
});

describe('Postgres planner, a new field stored in the column of a field the change removes', () => {
  it('drops the column and adds it as new, and asks about the removed field at the drop', async () => {
    const result = plan(
      contractOf('a'.repeat(64), { User: { table: 'users', fields: { nick: 'n' } } }),
      contractOf('b'.repeat(64), { User: { table: 'users', fields: { alias: 'n' } } }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop column "n" from "users"',
      'Add column n to users',
    ]);
    expect(
      result.dataLoss.map(({ operationIndex, subject }) => ({ operationIndex, subject })),
    ).toEqual([{ operationIndex: 0, subject: nick }]);
    expect(result.plan.renderTypeScript(workspaceMigrationModule.postgres)).not.toContain(
      'renameColumn',
    );
  });

  it('drops the index of the column with it, and creates it again on the new column', async () => {
    const result = plan(
      contractOf('from', {
        User: { table: 'users', fields: { nick: 'n' }, indexes: { users_n_idx: ['n'] } },
      }),
      contractOf('to', {
        User: { table: 'users', fields: { alias: 'n' }, indexes: { users_n_idx: ['n'] } },
      }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop column "n" from "users"',
      'Add column n to users',
      'Create index "users_n_idx" on "users"',
    ]);
    expect(result.dataLoss.map(({ subject }) => subject)).toEqual([nick]);
  });

  it('drops the unique constraint of the column with it, and adds it again on the new column', async () => {
    const result = plan(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n' }, uniques: [['n']] } }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n' }, uniques: [['n']] } }),
    );
    const labels = await labelsOf(result);
    expect(labels.slice(0, 2)).toEqual(['Drop column "n" from "users"', 'Add column n to users']);
    expect(labels).toHaveLength(3);
    expect(result.dataLoss.map(({ subject }) => subject)).toEqual([nick]);
  });

  it('drops the check of the column before the column, and adds it again on the new column', async () => {
    const checks = { users_n_check: '"n" > 0' };
    const result = plan(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n?' }, checks } }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n?' }, checks } }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop check constraint "users_n_check" on "users"',
      'Drop column "n" from "users"',
      'Add column "n" to "users"',
      'Add check constraint "users_n_check" on "users"',
    ]);
    expect(result.dataLoss.map(({ subject }) => subject)).toEqual([nick]);
  });

  it('keeps a check and an expression index that do not name the column, as Postgres keeps them', async () => {
    const spec = {
      checks: { users_id_check: '"id" > 0' },
      expressionIndexes: { users_id_expr_idx: '("id" + 1)' },
    };
    const result = plan(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n?' }, ...spec } }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n?' }, ...spec } }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop column "n" from "users"',
      'Add column "n" to "users"',
    ]);
  });

  it('drops an expression index that names the column before the column, and creates it again', async () => {
    const expressionIndexes = { users_n_expr_idx: '("n" + 1)' };
    const result = plan(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n?' }, expressionIndexes } }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n?' }, expressionIndexes } }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop index "users_n_expr_idx"',
      'Drop column "n" from "users"',
      'Add column "n" to "users"',
      'Create index "users_n_expr_idx" on "users"',
    ]);
  });

  it('drops a row-level security policy that names the column before the column, and creates it again', async () => {
    const policies = { users_n_read: '("n" > 0)', users_id_read: '("id" > 0)' };
    const result = plan(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n?' }, policies } }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n?' }, policies } }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop RLS policy "users_n_read" on "users"',
      'Drop column "n" from "users"',
      'Add column "n" to "users"',
      'Create RLS policy "users_n_read" on "users"',
    ]);
    expect(result.dataLoss.map(({ subject }) => subject)).toEqual([nick]);
    expect(result.accessChanges).toEqual([]);
  });

  it('drops a policy of another table that names the table and the column before the column', async () => {
    const usersOfPositive = { posts_read: '(EXISTS (SELECT 1 FROM users WHERE users.n > 0))' };
    const posts = { Post: { table: 'posts', fields: {}, policies: usersOfPositive } };
    const result = plan(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n?' } }, ...posts }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n?' } }, ...posts }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop RLS policy "posts_read" on "posts"',
      'Drop column "n" from "users"',
      'Add column "n" to "users"',
      'Create RLS policy "posts_read" on "posts"',
    ]);
    expect(result.dataLoss.map(({ subject }) => subject)).toEqual([nick]);
    expect(result.accessChanges).toEqual([]);
  });

  it('refuses, before asking, to drop a column that a policy of a table the plan does not manage uses', () => {
    const usersOfPositive = { posts_read: '(EXISTS (SELECT 1 FROM users WHERE users.n > 0))' };
    const posts = {
      Post: {
        table: 'posts',
        fields: {},
        policies: usersOfPositive,
        control: 'observed' as const,
      },
    };
    const result = planResult(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n?' } }, ...posts }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n?' } }, ...posts }),
    );
    expect(result).toMatchObject({
      kind: 'failure',
      conflicts: [
        {
          summary:
            'Cannot drop column "users"."n": policy "posts_read" of table "posts" uses it, and table "posts" has control policy "observed"',
        },
      ],
    });
    const [conflict] = result.kind === 'failure' ? result.conflicts : [];
    expect(conflict?.why).toContain('--rename User.nick:User.alias');
  });

  it('refuses to drop a column that a policy of a table this contract does not declare uses', () => {
    const usersOfPositive = { posts_read: '(EXISTS (SELECT 1 FROM users WHERE users.n > 0))' };
    const posts = { Post: { table: 'posts', fields: {}, policies: usersOfPositive } };
    const result = planResult(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n?' } } }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n?' } } }),
      [],
      contractOf('database', { User: { table: 'users', fields: { nick: 'n?' } }, ...posts }),
    );
    expect(result).toMatchObject({
      kind: 'failure',
      conflicts: [
        {
          summary:
            'Cannot drop column "users"."n": policy "posts_read" of table "posts" uses it, and the contract does not declare table "posts"',
        },
      ],
    });
  });

  it('drops a partial index whose predicate names the column before the column, and creates it again', async () => {
    const partialIndexes = { users_id_partial_idx: '"n" > 0' };
    const result = plan(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n?' }, partialIndexes } }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n?' }, partialIndexes } }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop index "users_id_partial_idx"',
      'Drop column "n" from "users"',
      'Add column "n" to "users"',
      'Create index "users_id_partial_idx" on "users"',
    ]);
  });
});
