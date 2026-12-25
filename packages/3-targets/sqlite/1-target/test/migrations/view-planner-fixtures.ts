import { createHash } from 'node:crypto';
import {
  type Contract,
  type ControlPolicy,
  coreHash,
  profileHash,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import {
  APP_SPACE_ID,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import {
  SqlStorage,
  type StorageColumnInput,
  StorageTable,
  StorageView,
} from '@internal/sql-contract/types';
import type { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { applicationDomainOf } from '@repo/test-utils';
import { sqliteContractToSchema } from '../../src/core/migrations/diff-database-schema';
import { createSqliteMigrationPlanner } from '../../src/core/migrations/planner';
import { sqliteCreateNamespace } from '../../src/core/sqlite-unbound-database';
import { sqliteTestComponents, sqliteTestTypes } from '../sqlite-test-types';

export const integer = { dataType: 'sqlite/integer', codecId: 'sqlite/integer@1', nullable: false };
export const text = { dataType: 'sqlite/text', codecId: 'sqlite/text@1', nullable: false };
export const real = { dataType: 'sqlite/real', codecId: 'sqlite/real@1', nullable: false };

type Columns = Readonly<Record<string, StorageColumnInput>>;

export const tableOf = (columns: Columns = { id: integer }, control?: ControlPolicy) =>
  new StorageTable({
    columns,
    primaryKey: { columns: ['id'] },
    uniques: [],
    indexes: [],
    foreignKeys: [],
    ...(control === undefined ? {} : { control }),
  });

export const viewOf = (
  columns: ConstructorParameters<typeof StorageView>[0]['columns'] = { id: integer },
  control: 'external' | 'observed' = 'external',
) => new StorageView({ columns, control });

export interface Entries {
  readonly table?: Readonly<Record<string, StorageTable>>;
  readonly view?: Readonly<Record<string, StorageView>>;
}

export function contractOf(
  { table = {}, view }: Entries,
  defaultControlPolicy?: ControlPolicy,
): Contract<SqlStorage> {
  return {
    target: 'sqlite',
    targetFamily: 'sql',
    profileHash: profileHash('views'),
    ...(defaultControlPolicy === undefined ? {} : { defaultControlPolicy }),
    storage: new SqlStorage({
      storageHash: coreHash(
        createHash('sha256').update(JSON.stringify({ table, view })).digest('hex'),
      ),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: { table, ...(view === undefined ? {} : { view }) },
        }),
      },
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

const lowerer: ExecuteRequestLowerer = {
  lower: () => {
    throw new Error('the planner lowers through lowerToExecuteRequest()');
  },
  renderColumnDefault: async () => '',
  lowerToExecuteRequest: async () => ({ sql: 'SELECT 1', params: [] }),
};

export interface PlanInput {
  readonly from: Contract<SqlStorage> | null;
  readonly to: Contract<SqlStorage>;
  readonly statements?: readonly ResolvedMigrationStatement[];
}

function plan(input: PlanInput & { readonly schema: SqlSchemaIR }) {
  return createSqliteMigrationPlanner(lowerer).plan({
    contract: input.to,
    schema: input.schema,
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
    fromContract: input.from,
    origin: input.from === null ? null : { storageHash: input.from.storage.storageHash },
    statements: input.statements ?? [],
    frameworkComponents: sqliteTestComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
}

/** What `migration plan` plans: from the tree the origin contract describes. */
export const planFromContract = (input: PlanInput) =>
  plan({ ...input, schema: sqliteContractToSchema(input.from, sqliteTestTypes) });

/** What `db init` and `db update` plan: from the tree read from a database. */
export const planFromDatabase = (input: PlanInput & { readonly schema: SqlSchemaIR }) =>
  plan(input);
