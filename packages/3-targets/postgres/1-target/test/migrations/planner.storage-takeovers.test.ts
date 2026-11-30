import { asNamespaceId, type Contract, coreHash, profileHash } from '@internal/contract/types';
import {
  APP_SPACE_ID,
  planOriginOf,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { SqlStorage, StorageTable } from '@internal/sql-contract/types';
import { applicationDomainOf, workspaceMigrationModule } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createPostgresMigrationPlanner } from '../../src/core/migrations/planner';
import { postgresContractToSchema } from '../../src/core/migrations/postgres-contract-to-schema';
import { postgresCreateNamespace } from '../../src/core/postgres-schema';
import { postgresTypeComponents } from '../postgres-type-lookups';
import { stubLowerer } from './rename-table-fixtures';

const ALL_CLASSES = { allowedOperationClasses: ['additive', 'widening', 'destructive'] as const };
const NS = asNamespaceId(UNBOUND_NAMESPACE_ID);

interface ModelSpec {
  readonly table: string;
  /** Field name to column name, besides `id`; a column whose name ends in `?` takes NULL. */
  readonly fields: Readonly<Record<string, string>>;
}

/** One model per entry, each in its table with an `id` primary key and an int4 column per field. */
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
              Object.values(models).map((spec) => [
                spec.table,
                new StorageTable({
                  columns: Object.fromEntries(
                    columnsOf(spec).map(({ column, nullable }) => [
                      column,
                      { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable },
                    ]),
                  ),
                  primaryKey: { columns: ['id'] },
                  uniques: [],
                  indexes: [],
                  foreignKeys: [],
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
        Object.entries(models).map(([model, spec]) => [
          model,
          {
            fields: Object.fromEntries(
              columnsOf(spec).map(({ field, nullable }) => [
                field,
                { nullable, type: { kind: 'scalar', codecId: 'pg/int4@1' } },
              ]),
            ),
            relations: {},
            storage: {
              table: spec.table,
              namespaceId: UNBOUND_NAMESPACE_ID,
              fields: Object.fromEntries(
                columnsOf(spec).map(({ field, column }) => [field, { column }]),
              ),
            },
          },
        ]),
      ),
    }),
    requiredCapabilities: {},
    extensions: {},
    meta: {},
  };
}

function plan(
  from: Contract<SqlStorage>,
  to: Contract<SqlStorage>,
  statements: readonly ResolvedMigrationStatement[] = [],
) {
  const result = createPostgresMigrationPlanner(stubLowerer).plan({
    contract: to,
    schema: postgresContractToSchema(from, postgresTypeComponents),
    policy: ALL_CLASSES,
    fromContract: from,
    origin: planOriginOf(from),
    statements,
    frameworkComponents: postgresTypeComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  return result;
}

async function labelsOf(result: ReturnType<typeof plan>): Promise<readonly string[]> {
  return (await Promise.all(result.plan.operations)).map((op) => op.label);
}

const account = { Account: { table: 'accounts', fields: { name: 'name' } } };
const person = { Person: { table: 'accounts', fields: { name: 'name' } } };

describe('Postgres planner, a new model or field stored where one the change removes was', () => {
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
      'this.deleteRows({ table: "accounts" })',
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

  it('moves the column of a removed field out of the way and asks about the field', async () => {
    const result = plan(
      contractOf('from', { User: { table: 'users', fields: { nick: 'n' } } }),
      contractOf('to', { User: { table: 'users', fields: { alias: 'n' } } }),
    );
    expect(await labelsOf(result)).toEqual([
      'Rename column "users"."n" to "prisma_deleted_n"',
      'Drop column "prisma_deleted_n" from "users"',
      'Add column n to users',
    ]);
    expect(result.dataLoss.map(({ subject }) => subject)).toEqual([
      { kind: 'field', namespaceId: NS, model: 'User', field: 'nick' },
    ]);
  });
});
