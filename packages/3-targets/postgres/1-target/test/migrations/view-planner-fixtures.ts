import { createHash } from 'node:crypto';
import { type Contract, type ControlPolicy, coreHash, profileHash } from '@internal/contract/types';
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
import { applicationDomainOf } from '@repo/test-utils';
import { createPostgresMigrationPlanner } from '../../src/core/migrations/planner';
import { postgresContractToSchema } from '../../src/core/migrations/postgres-contract-to-schema';
import { PostgresNativeEnum } from '../../src/core/postgres-native-enum';
import { postgresCreateNamespace } from '../../src/core/postgres-schema';
import { PostgresDatabaseSchemaNode } from '../../src/core/schema-ir/postgres-database-schema-node';
import { postgresTypeComponents } from '../postgres-type-lookups';
import { stubLowerer } from './rename-table-fixtures';

export const int4 = { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false };
export const int8 = { dataType: 'pg/int8', codecId: 'pg/int8@1', nullable: false };
export const numeric = {
  dataType: 'pg/numeric',
  codecId: 'pg/numeric-bignumber@1',
  nullable: false,
};

type Columns = Readonly<Record<string, StorageColumnInput>>;

export function tableOf(
  columns: Columns = { id: int4 },
  foreignKeys: ConstructorParameters<typeof StorageTable>[0]['foreignKeys'] = [],
  primaryKey: readonly string[] = ['id'],
  control?: ControlPolicy,
): StorageTable {
  return new StorageTable({
    columns,
    primaryKey: { columns: primaryKey },
    uniques: [],
    indexes: [],
    foreignKeys,
    ...(control === undefined ? {} : { control }),
  });
}

export function viewOf(
  columns: ConstructorParameters<typeof StorageView>[0]['columns'] = { id: int4 },
  control: 'external' | 'observed' = 'external',
) {
  return new StorageView({ columns, control });
}

export interface NamespaceEntries {
  readonly table?: Readonly<Record<string, StorageTable>>;
  readonly view?: Readonly<Record<string, StorageView>>;
  /** Each native enum type with its members. */
  readonly enums?: Readonly<Record<string, readonly string[]>>;
}

/** A contract with the `public` namespace the contract builder always adds. */
export function contractOf(
  namespaces: Readonly<Record<string, NamespaceEntries>>,
  defaultControlPolicy?: ControlPolicy,
): Contract<SqlStorage> {
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('views'),
    ...(defaultControlPolicy === undefined ? {} : { defaultControlPolicy }),
    storage: new SqlStorage({
      storageHash: coreHash(createHash('sha256').update(JSON.stringify(namespaces)).digest('hex')),
      namespaces: Object.fromEntries(
        Object.entries({ public: {}, ...namespaces }).map(([namespaceId, entries]) => {
          const { enums = {}, table = {}, view }: NamespaceEntries = entries;
          return [
            namespaceId,
            postgresCreateNamespace({
              id: namespaceId,
              entries: {
                table,
                ...(view === undefined ? {} : { view }),
                native_enum: Object.fromEntries(
                  Object.entries(enums).map(([typeName, members]) => [
                    typeName,
                    new PostgresNativeEnum({
                      typeName,
                      members,
                    }),
                  ]),
                ),
              },
            }),
          ];
        }),
      ),
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

interface PlanInput {
  readonly from: Contract<SqlStorage> | null;
  readonly to: Contract<SqlStorage>;
  readonly statements?: readonly ResolvedMigrationStatement[];
}

function plan(
  input: PlanInput & { readonly schema: PostgresDatabaseSchemaNode; readonly additive?: boolean },
) {
  return createPostgresMigrationPlanner(stubLowerer).plan({
    contract: input.to,
    schema: input.schema,
    policy: {
      allowedOperationClasses:
        input.additive === true ? ['additive'] : ['additive', 'widening', 'destructive', 'data'],
    },
    fromContract: input.from,
    origin: null,
    statements: input.statements ?? [],
    frameworkComponents: postgresTypeComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
}

/** As `migration plan` plans: from the schema the origin contract describes. */
export function planMigration(input: PlanInput & { readonly additive?: boolean }) {
  return plan({ ...input, schema: postgresContractToSchema(input.from, postgresTypeComponents) });
}

/** The tree of a database that holds what `contract` describes. */
export function databaseOf(contract: Contract<SqlStorage>): PostgresDatabaseSchemaNode {
  const { namespaces, roles, extensions, existingSchemas } = postgresContractToSchema(
    contract,
    postgresTypeComponents,
  );
  return new PostgresDatabaseSchemaNode({
    namespaces,
    roles,
    extensions,
    existingSchemas: [...new Set([...existingSchemas, 'public'])],
    serverVersionNumber: 170000,
  });
}

/** As `db update` plans, or as `db init` does with `additive`: from a database. */
export function planDatabase(
  input: PlanInput & {
    readonly database: PostgresDatabaseSchemaNode;
    readonly additive?: boolean;
  },
) {
  return plan({ ...input, schema: input.database });
}

type PlanResult = ReturnType<typeof plan>;

export function succeeded(result: PlanResult): Extract<PlanResult, { readonly kind: 'success' }> {
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts, null, 2));
  return result;
}

export function conflictsOf(result: PlanResult) {
  if (result.kind !== 'failure') throw new Error('The plan was not refused.');
  return result.conflicts;
}

/** The id of each operation; for a step the user has to fill in, the operation the placeholder stands for. */
export async function operationIds(result: PlanResult): Promise<readonly string[]> {
  const settled = await Promise.allSettled(succeeded(result).plan.operations);
  return settled.map((entry) =>
    entry.status === 'fulfilled'
      ? entry.value.id
      : `unfilled ${String(entry.reason.meta?.operation?.id)}`,
  );
}
