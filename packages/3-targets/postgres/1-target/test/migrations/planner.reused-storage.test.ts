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
  type MigrationOperationPolicy,
  type PlanOrigin,
  planOriginOf,
  type ResolvedMigrationStatement,
  type SchemaOwnership,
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
import { PostgresDatabaseSchemaNode } from '../../src/core/schema-ir/postgres-database-schema-node';
import { PostgresNamespaceSchemaNode } from '../../src/core/schema-ir/postgres-namespace-schema-node';
import {
  type PostgresColumnDependent,
  PostgresTableSchemaNode,
} from '../../src/core/schema-ir/postgres-table-schema-node';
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
  namespace: string = UNBOUND_NAMESPACE_ID,
): Contract<SqlStorage> {
  const ns = asNamespaceId(namespace);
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
      ...(spec.base === undefined ? {} : { base: { namespace: ns, model: spec.base } }),
      ...(variants.length === 0
        ? {}
        : {
            discriminator: { field: 'type' },
            variants: Object.fromEntries(
              variants.map(([variant]) => [
                variant.toLowerCase(),
                { namespace: ns, model: variant },
              ]),
            ),
          }),
      storage: {
        table: spec.table,
        namespaceId: namespace,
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
        [namespace]: postgresCreateNamespace({
          id: namespace,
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
                        namespaceId: namespace,
                        tableName: spec.table,
                        columns: [column],
                      },
                      target: {
                        namespaceId: namespace,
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
                    namespaceId: namespace,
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
                    namespaceId: namespace,
                  }),
                ]),
            ),
          },
        }),
      },
    }),
    roots: {},
    domain: applicationDomainOf({
      ...(namespace === UNBOUND_NAMESPACE_ID ? {} : { namespaceId: namespace }),
      models: Object.fromEntries(
        Object.entries(models).map(([name, spec]) => [name, model(name, spec)]),
      ),
    }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

/**
 * Where a plan starts: `database` is the schema it reads, `origin` is `null` for a plan from a
 * database (`db update`) and the origin contract's for one from the contracts (`migration plan`).
 */
interface PlanStart {
  readonly database?: Contract<SqlStorage> | PostgresDatabaseSchemaNode;
  readonly origin?: PlanOrigin | null;
  readonly ownership?: SchemaOwnership;
  readonly policy?: MigrationOperationPolicy;
}

function planResult(
  from: Contract<SqlStorage>,
  to: Contract<SqlStorage>,
  statements: readonly ResolvedMigrationStatement[] = [],
  start: PlanStart = {},
) {
  const database = start.database ?? from;
  return createPostgresMigrationPlanner(stubLowerer).plan({
    contract: to,
    schema:
      database instanceof PostgresDatabaseSchemaNode
        ? database
        : postgresContractToSchema(database, postgresTypeComponents),
    policy: start.policy ?? ALL_CLASSES,
    fromContract: from,
    origin: start.origin === undefined ? planOriginOf(from) : start.origin,
    statements,
    frameworkComponents: postgresTypeComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
    ...(start.ownership === undefined ? {} : { ownership: start.ownership }),
  });
}

function plan(
  from: Contract<SqlStorage>,
  to: Contract<SqlStorage>,
  statements: readonly ResolvedMigrationStatement[] = [],
  start: PlanStart = {},
) {
  const result = planResult(from, to, statements, start);
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  return result;
}

/** The schema with `dependents` recorded on table `table`, as introspection reads them from the database. */
function withColumnDependents(
  schema: PostgresDatabaseSchemaNode,
  table: string,
  dependents: readonly PostgresColumnDependent[],
): PostgresDatabaseSchemaNode {
  return new PostgresDatabaseSchemaNode({
    ...schema,
    namespaces: Object.fromEntries(
      Object.entries(schema.namespaces).map(([key, namespace]) => [
        key,
        new PostgresNamespaceSchemaNode({
          ...namespace,
          tables: Object.fromEntries(
            Object.entries(namespace.tables).map(([name, node]) => [
              name,
              name === table
                ? new PostgresTableSchemaNode({ ...node, columnDependents: dependents })
                : node,
            ]),
          ),
        }),
      ]),
    ),
  });
}

async function labelsOf(result: ReturnType<typeof plan>): Promise<readonly string[]> {
  return (await Promise.all(result.plan.operations)).map((op) => op.label);
}

const account = { Account: { table: 'accounts', fields: { name: 'name' } } };
const person = { Person: { table: 'accounts', fields: { name: 'name' } } };
const nick = { kind: 'field', namespaceId: NS, model: 'User', field: 'nick' };
const nickToAlias: ResolvedMigrationStatement = {
  kind: 'rename',
  entity: 'field',
  from: { namespaceId: NS, model: 'User', field: 'nick' },
  to: { namespaceId: NS, model: 'User', field: 'alias' },
};
/** Contract space `ext` declares table `posts`, and both spaces declare the default namespace. */
const postsOfExt: SchemaOwnership = {
  declaresEntity: ({ entityKind, entityName }) => entityKind === 'table' && entityName === 'posts',
  namespaceDeclaringSpaces: () => [APP_SPACE_ID, 'ext'],
};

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
          'Deleting rows of "accounts" also deletes the rows of "orders" that reference them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at rows of "accounts".',
      },
    ]);
  });

  it('drops a foreign key into the table that the change removes before deleting the rows, and does not name its table', async () => {
    const order = (references: ModelSpec['references']) => ({
      Order: {
        table: 'orders',
        fields: { accountId: 'account_id' },
        ...(references === undefined ? {} : { references }),
      },
    });
    const result = plan(
      contractOf('from', {
        ...account,
        ...order({ account_id: { table: 'accounts', onDelete: 'noAction' } }),
      }),
      contractOf('to', { ...person, ...order(undefined) }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop constraint "orders_account_id_fkey" on "orders"',
      'Delete every row of "accounts"',
    ]);
    expect(result.dataLoss).toEqual([
      {
        operationIndex: 1,
        subject: { kind: 'model', namespaceId: NS, model: 'Account' },
        loss: 'drop',
        label: 'Delete every row of "accounts"',
      },
    ]);
  });

  it('drops the foreign key into the table of a table the change drops before deleting the rows', async () => {
    const order = {
      Order: {
        table: 'orders',
        fields: { accountId: 'account_id' },
        references: { account_id: { table: 'accounts', onDelete: 'cascade' as const } },
      },
    };
    const result = plan(contractOf('from', { ...account, ...order }), contractOf('to', person));
    expect(await labelsOf(result)).toEqual([
      'Drop constraint "orders_account_id_fkey" on "orders"',
      'Delete every row of "accounts"',
      'Drop table "orders"',
    ]);
    expect(result.dataLoss.map(({ keepDataAdvice }) => keepDataAdvice)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('drops the foreign key of a table the change drops that a cascade reaches before deleting the rows, so the cascade stops there', async () => {
    const orders = {
      Order: {
        table: 'orders',
        fields: { accountId: 'account_id' },
        references: { account_id: { table: 'accounts', onDelete: 'cascade' as const } },
      },
    };
    const invoices = {
      Invoice: {
        table: 'invoices',
        fields: { orderId: 'order_id' },
        references: { order_id: { table: 'orders', onDelete: 'cascade' as const } },
      },
    };
    const note = (references: ModelSpec['references']) => ({
      Note: {
        table: 'notes',
        fields: { invoiceId: 'invoice_id' },
        ...(references === undefined ? {} : { references }),
      },
    });
    const result = plan(
      contractOf('from', {
        ...account,
        ...orders,
        ...invoices,
        ...note({ invoice_id: { table: 'invoices', onDelete: 'cascade' } }),
      }),
      contractOf('to', { ...person, ...orders, ...note(undefined) }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop constraint "invoices_order_id_fkey" on "invoices"',
      'Delete every row of "accounts"',
      'Drop constraint "notes_invoice_id_fkey" on "notes"',
      'Drop table "invoices"',
    ]);
    expect(result.dataLoss.map(({ keepDataAdvice }) => keepDataAdvice)).toEqual([
      'Deleting rows of "accounts" also deletes the rows of "orders" that reference them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at rows of "accounts".',
      undefined,
    ]);
  });

  it('drops a non-cascading foreign key of a table the change drops into a table a cascade reaches before deleting the rows', async () => {
    const orders = {
      Order: {
        table: 'orders',
        fields: { accountId: 'account_id' },
        references: { account_id: { table: 'accounts', onDelete: 'cascade' as const } },
      },
    };
    const invoices = {
      Invoice: {
        table: 'invoices',
        fields: { orderId: 'order_id' },
        references: { order_id: { table: 'orders', onDelete: 'noAction' as const } },
      },
    };
    const result = plan(
      contractOf('from', { ...account, ...orders, ...invoices }),
      contractOf('to', { ...person, ...orders }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop constraint "invoices_order_id_fkey" on "invoices"',
      'Delete every row of "accounts"',
      'Drop table "invoices"',
    ]);
    expect(result.dataLoss.map(({ keepDataAdvice }) => keepDataAdvice)).toEqual([
      'Deleting rows of "accounts" also deletes the rows of "orders" that reference them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at rows of "accounts".',
      undefined,
    ]);
  });

  it('drops a foreign key the change removes that a cascade reaches before deleting the rows, so the delete does not fail on it', async () => {
    const orders = {
      Order: {
        table: 'orders',
        fields: { accountId: 'account_id' },
        references: { account_id: { table: 'accounts', onDelete: 'cascade' as const } },
      },
    };
    const note = (references: ModelSpec['references']) => ({
      Note: {
        table: 'notes',
        fields: { orderId: 'order_id' },
        ...(references === undefined ? {} : { references }),
      },
    });
    const result = plan(
      contractOf('from', {
        ...account,
        ...orders,
        ...note({ order_id: { table: 'orders', onDelete: 'noAction' } }),
      }),
      contractOf('to', { ...person, ...orders, ...note(undefined) }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop constraint "notes_order_id_fkey" on "notes"',
      'Delete every row of "accounts"',
    ]);
    expect(result.dataLoss.map(({ keepDataAdvice }) => keepDataAdvice)).toEqual([
      'Deleting rows of "accounts" also deletes the rows of "orders" that reference them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at rows of "accounts".',
    ]);
  });

  it('refuses to plan the drop of a foreign key of a table the change drops when the policy does not allow it', () => {
    const order = {
      Order: {
        table: 'orders',
        fields: { accountId: 'account_id' },
        references: { account_id: { table: 'accounts', onDelete: 'cascade' as const } },
      },
    };
    const result = planResult(
      contractOf('from', { ...account, ...order }),
      contractOf('to', person),
      [],
      { policy: { allowedOperationClasses: ['additive', 'destructive'] } },
    );
    expect(result.kind === 'failure' ? result.conflicts : result.kind).toEqual([
      expect.objectContaining({
        summary:
          'Operation "Drop constraint "orders_account_id_fkey" on "orders"" requires class "widening", but policy allows only: additive, destructive',
        refusedOperationClass: 'widening',
      }),
    ]);
  });

  it('names the tables that a chain of cascading foreign keys reaches from the deleted rows, each once', () => {
    const chain = {
      Order: {
        table: 'orders',
        fields: { accountId: 'account_id', lastItemId: 'last_item_id?' },
        references: {
          account_id: { table: 'accounts', onDelete: 'cascade' as const },
          last_item_id: { table: 'order_items', onDelete: 'cascade' as const },
        },
      },
      OrderItem: {
        table: 'order_items',
        fields: { orderId: 'order_id' },
        references: { order_id: { table: 'orders', onDelete: 'cascade' as const } },
      },
      Shipment: {
        table: 'shipments',
        fields: { itemId: 'item_id?' },
        references: { item_id: { table: 'order_items', onDelete: 'setNull' as const } },
      },
    };
    const result = plan(
      contractOf('from', { ...account, ...chain }),
      contractOf('to', { ...person, ...chain }),
    );
    expect(result.dataLoss.map(({ keepDataAdvice }) => keepDataAdvice)).toEqual([
      'Deleting rows of "accounts" also deletes the rows of "orders" and "order_items" that reference them and sets the reference to NULL in the rows of "shipments" that reference them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at rows of "accounts".',
    ]);
  });

  it('keeps a foreign key into the table that the change changes in place after deleting the rows, and names its table', async () => {
    const order = (onDelete: ReferentialAction) => ({
      Order: {
        table: 'orders',
        fields: { accountId: 'account_id' },
        references: { account_id: { table: 'accounts', onDelete } },
      },
    });
    const result = plan(
      contractOf('from', { ...account, ...order('cascade') }),
      contractOf('to', { ...person, ...order('restrict') }),
    );
    expect(await labelsOf(result)).toEqual([
      'Delete every row of "accounts"',
      'Drop constraint "orders_account_id_fkey" on "orders"',
      'Add foreign key "orders_account_id_fkey" on "orders"',
    ]);
    expect(result.dataLoss.map(({ keepDataAdvice }) => keepDataAdvice)).toEqual([
      'Deleting rows of "accounts" also deletes the rows of "orders" that reference them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at rows of "accounts".',
    ]);
  });

  it('names a table whose cascading foreign key acts on the deletion when the plan also renames the namespace', async () => {
    const order = {
      Order: {
        table: 'orders',
        fields: { accountId: 'account_id' },
        references: { account_id: { table: 'accounts', onDelete: 'cascade' as const } },
      },
    };
    const result = plan(
      contractOf('from', { ...account, ...order }, 'old_app'),
      contractOf('to', { ...person, ...order }, 'new_app'),
      [
        {
          kind: 'rename',
          entity: 'namespace',
          from: asNamespaceId('old_app'),
          to: asNamespaceId('new_app'),
        },
      ],
    );
    expect(await labelsOf(result)).toEqual([
      'Rename schema "old_app" to "new_app"',
      'Delete every row of "accounts"',
    ]);
    expect(result.dataLoss.map(({ keepDataAdvice }) => keepDataAdvice)).toEqual([
      'Deleting rows of "accounts" also deletes the rows of "orders" that reference them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at rows of "accounts".',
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
      'Deleting rows of "tasks" also deletes the rows of "comments" that reference them, sets the reference to NULL in the rows of "links" that reference them and fails the delete if a row of "notes" references them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at rows of "tasks".',
    ]);
  });

  it("names no table for a foreign key that the plan replaces around the deletion of a removed variant's rows", async () => {
    const task = { Task: { table: 'tasks', fields: { type: 'type' } } };
    const others = (onDelete: ReferentialAction) => ({
      Comment: {
        table: 'comments',
        fields: { taskId: 'task_id' },
        references: { task_id: { table: 'tasks', onDelete } },
      },
      Feature: { table: 'tasks', base: 'Task', fields: {} },
    });
    const result = plan(
      contractOf('from', {
        ...task,
        ...others('cascade'),
        Bug: { table: 'tasks', base: 'Task', fields: {} },
      }),
      contractOf('to', { ...task, ...others('restrict') }),
    );
    expect(await labelsOf(result)).toEqual([
      'Drop constraint "comments_task_id_fkey" on "comments"',
      'Delete the rows of "tasks" that hold value "bug" in column "type"',
      'Add foreign key "comments_task_id_fkey" on "comments"',
    ]);
    expect(result.dataLoss.map(({ keepDataAdvice }) => keepDataAdvice)).toEqual([undefined]);
  });

  it("names a table that the deletion of a removed variant's rows cascades into when the plan also renames the namespace", async () => {
    const task = { Task: { table: 'tasks', fields: { type: 'type' } } };
    const others = {
      Comment: {
        table: 'comments',
        fields: { taskId: 'task_id' },
        references: { task_id: { table: 'tasks', onDelete: 'cascade' as const } },
      },
      Feature: { table: 'tasks', base: 'Task', fields: {} },
    };
    const result = plan(
      contractOf(
        'from',
        { ...task, ...others, Bug: { table: 'tasks', base: 'Task', fields: {} } },
        'old_app',
      ),
      contractOf('to', { ...task, ...others }, 'new_app'),
      [
        {
          kind: 'rename',
          entity: 'namespace',
          from: asNamespaceId('old_app'),
          to: asNamespaceId('new_app'),
        },
      ],
    );
    expect(await labelsOf(result)).toEqual([
      'Rename schema "old_app" to "new_app"',
      'Delete the rows of "tasks" that hold value "bug" in column "type"',
    ]);
    expect(result.dataLoss.map(({ keepDataAdvice }) => keepDataAdvice)).toEqual([
      'Deleting rows of "tasks" also deletes the rows of "comments" that reference them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at rows of "tasks".',
    ]);
  });
});

describe('Postgres planner, the rows of a removed variant that shares its table', () => {
  it('names the table itself when rows of other variants reference the deleted rows through a foreign key of the table', () => {
    const task = {
      Task: {
        table: 'tasks',
        fields: { type: 'type', parentId: 'parent_id?' },
        references: { parent_id: { table: 'tasks', onDelete: 'cascade' as const } },
      },
      Feature: { table: 'tasks', base: 'Task', fields: {} },
    };
    const result = plan(
      contractOf('from', { ...task, Bug: { table: 'tasks', base: 'Task', fields: {} } }),
      contractOf('to', task),
    );
    expect(result.dataLoss.map(({ keepDataAdvice }) => keepDataAdvice)).toEqual([
      'Deleting rows of "tasks" also deletes the rows of "tasks" that reference them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at rows of "tasks".',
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

  describe('refuses, before asking, to drop a column that a policy of a table the plan does not create again uses, and plans the rename it offers', () => {
    const usersOfPositive = { posts_read: '(EXISTS (SELECT 1 FROM users WHERE users.n > 0))' };
    const fromUsers = { User: { table: 'users', fields: { nick: 'n?' } } };
    const toUsers = { User: { table: 'users', fields: { alias: 'n?' } } };
    const postsWith = (control?: ControlPolicy) => ({
      Post: {
        table: 'posts',
        fields: {},
        policies: usersOfPositive,
        ...(control === undefined ? {} : { control }),
      },
    });

    function expectRefused(result: ReturnType<typeof planResult>, summary: string) {
      expect(result).toMatchObject({ kind: 'failure', conflicts: [{ summary }] });
      const [conflict] = result.kind === 'failure' ? result.conflicts : [];
      expect(conflict?.why).toContain('--rename User.nick:User.alias');
    }

    it.each(['observed', 'tolerated'] as const)(
      'a table this contract declares as %s',
      async (control) => {
        const from = contractOf('from', { ...fromUsers, ...postsWith(control) });
        const to = contractOf('to', { ...toUsers, ...postsWith(control) });
        expectRefused(
          planResult(from, to),
          `Cannot drop column "users"."n": row-level security policy "posts_read" of table "posts" uses it, and table "posts" is set to @@control(${control})`,
        );
        expect(await labelsOf(plan(from, to, [nickToAlias]))).toEqual([]);
      },
    );

    it.each([
      [
        'a table in a schema no contract declares, read from the database',
        {
          kind: 'policy',
          name: 'audit_read',
          identity: 'audit_read on ext.audit',
          policyOn: { schemaName: 'ext', table: 'audit' },
        },
        'row-level security policy "audit_read" of table "ext.audit" uses it, and the contract does not declare table "ext.audit"',
      ],
      [
        'no table, such as a view, read from the database',
        {
          kind: 'view',
          name: 'user_names',
          identity: 'reporting.user_names',
          policyOn: undefined,
        },
        'view "reporting.user_names" uses it and would stop the drop',
      ],
      [
        'no table, such as a foreign key into the column, read from the database',
        {
          kind: 'table constraint',
          name: 'posts_author_n_fkey',
          identity: 'posts_author_n_fkey on ext.posts',
          policyOn: undefined,
        },
        'table constraint "posts_author_n_fkey on ext.posts" uses it and would stop the drop',
      ],
    ])('%s', async (_, dependent, reason) => {
      const from = contractOf('from', fromUsers);
      const to = contractOf('to', toUsers);
      const start = {
        database: withColumnDependents(
          postgresContractToSchema(from, postgresTypeComponents),
          'users',
          [{ column: 'n', ...dependent }],
        ),
        origin: null,
      };
      expectRefused(planResult(from, to, [], start), `Cannot drop column "users"."n": ${reason}`);
      expect(await labelsOf(plan(from, to, [nickToAlias], start))).toEqual([]);
    });

    it('a table this contract declares that the database does not show, which the plan cannot drop the policy of', async () => {
      const from = contractOf('from', { ...fromUsers, ...postsWith() });
      const to = contractOf('to', { ...toUsers, ...postsWith() });
      const start = {
        database: withColumnDependents(
          postgresContractToSchema(contractOf('database', fromUsers), postgresTypeComponents),
          'users',
          [
            {
              column: 'n',
              kind: 'policy',
              name: 'posts_read',
              identity: 'posts_read on public.posts',
              policyOn: { schemaName: 'public', table: 'posts' },
            },
          ],
        ),
        origin: null,
      };
      const result = planResult(from, to, [], start);
      expectRefused(
        result,
        'Cannot drop column "users"."n": row-level security policy "posts_read" of table "posts" uses it, and the database does not show that table to the role db update connects as, so "posts_read" would stop the drop',
      );
      expect(result.kind === 'failure' ? result.conflicts[0]?.why : undefined).toBe(
        'Your contract removes field "User.nick" and adds field "User.alias", stored in the same column, "n". Deleting the values of "User.nick" would drop column "n". Row-level security policy "posts_read" of table "posts" uses it, and the database does not show that table to the role db update connects as, so dropping the column would fail. Drop or change "posts_read" first. To keep the values of column "n" for "User.alias", pass `--rename User.nick:User.alias`. To give "User.alias" its own values, pass that rename, then change the values of column "n" yourself in each database you apply this rename to.',
      );
    });

    it('names a foreign key into the column, read from the database, by the name a user drops it by', () => {
      const from = contractOf('from', fromUsers);
      const to = contractOf('to', toUsers);
      const start = {
        database: withColumnDependents(
          postgresContractToSchema(from, postgresTypeComponents),
          'users',
          [
            {
              column: 'n',
              kind: 'table constraint',
              name: 'posts_author_n_fkey',
              identity: 'posts_author_n_fkey on ext.posts',
              policyOn: undefined,
            },
          ],
        ),
        origin: null,
      };
      const result = planResult(from, to, [], start);
      expect(result.kind === 'failure' ? result.conflicts[0]?.why : undefined).toBe(
        'Your contract removes field "User.nick" and adds field "User.alias", stored in the same column, "n". Deleting the values of "User.nick" would drop column "n". Table constraint "posts_author_n_fkey on ext.posts" uses column "n", so dropping the column would fail. Drop or change "posts_author_n_fkey" first. To keep the values of column "n" for "User.alias", pass `--rename User.nick:User.alias`. To give "User.alias" its own values, pass that rename, then change the values of column "n" yourself in each database you apply this rename to.',
      );
    });

    it('a table another contract space declares, read from the database', async () => {
      const from = contractOf('from', fromUsers);
      const to = contractOf('to', toUsers);
      const start = {
        database: contractOf('database', { ...fromUsers, ...postsWith() }),
        origin: null,
        ownership: postsOfExt,
      };
      expectRefused(
        planResult(from, to, [], start),
        'Cannot drop column "users"."n": row-level security policy "posts_read" of table "posts" uses it, and an extension declares table "posts"',
      );
      expect(await labelsOf(plan(from, to, [nickToAlias], start))).toEqual([]);
    });

    it('any column, when the plan is made from the contracts and another contract space may declare such a policy', async () => {
      const from = contractOf('from', fromUsers);
      const to = contractOf('to', toUsers);
      const start = { ownership: postsOfExt };
      expectRefused(
        planResult(from, to, [], start),
        'Cannot drop column "users"."n": extension "ext" may add objects that use it',
      );
      expect(await labelsOf(plan(from, to, [nickToAlias], start))).toEqual([]);
    });
  });

  it('drops the column from the contracts when no other contract space is in the composition', async () => {
    const result = plan(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n?' } } }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n?' } } }),
      [],
      {
        ownership: {
          declaresEntity: () => false,
          namespaceDeclaringSpaces: () => [APP_SPACE_ID],
        },
      },
    );
    expect(await labelsOf(result)).toEqual([
      'Drop column "n" from "users"',
      'Add column "n" to "users"',
    ]);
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
