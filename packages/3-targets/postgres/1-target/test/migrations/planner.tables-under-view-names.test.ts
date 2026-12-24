/** A plan leaves alone a table that no contract declares and that has the name of a view the contract declares. A table the origin contract declares became a view, and is dropped. */
import {
  asNamespaceId,
  type Contract,
  coreHash,
  profileHash,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import {
  APP_SPACE_ID,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import { SqlStorage, StorageTable, StorageView } from '@internal/sql-contract/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createPostgresMigrationPlanner } from '../../src/core/migrations/planner';
import { postgresContractToSchema } from '../../src/core/migrations/postgres-contract-to-schema';
import { postgresCreateNamespace } from '../../src/core/postgres-schema';
import { postgresTypeComponents } from '../postgres-type-lookups';
import { stubLowerer } from './rename-table-fixtures';

const id = { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false };
const table = new StorageTable({
  columns: { id },
  primaryKey: { columns: ['id'] },
  uniques: [],
  indexes: [],
  foreignKeys: [],
});
const view = new StorageView({ columns: { id }, control: 'observed' });

type Namespaces = Readonly<
  Record<
    string,
    {
      readonly table?: Readonly<Record<string, StorageTable>>;
      readonly view?: Readonly<Record<string, StorageView>>;
    }
  >
>;

/** A contract with the `public` namespace the contract builder always adds. */
function contractOf(namespaces: Namespaces): Contract<SqlStorage> {
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('tables-under-view-names'),
    storage: new SqlStorage({
      storageHash: coreHash(JSON.stringify(namespaces)),
      namespaces: Object.fromEntries(
        Object.entries({ public: {}, ...namespaces }).map(([namespaceId, entries]) => [
          namespaceId,
          postgresCreateNamespace({ id: namespaceId, entries: { table: {}, ...entries } }),
        ]),
      ),
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

async function planned(input: {
  readonly live: Contract<SqlStorage>;
  readonly from: Contract<SqlStorage>;
  readonly to: Contract<SqlStorage>;
  readonly statements?: readonly ResolvedMigrationStatement[];
}): Promise<readonly string[]> {
  const result = createPostgresMigrationPlanner(stubLowerer).plan({
    contract: input.to,
    schema: postgresContractToSchema(input.live, postgresTypeComponents),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract: input.from,
    origin: null,
    statements: input.statements ?? [],
    frameworkComponents: postgresTypeComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  const operations = await Promise.all(result.plan.operations);
  return operations.map((operation) => operation.id);
}

describe('a live table with the name of a view the contract declares', () => {
  it.each(['public', UNBOUND_NAMESPACE_ID])(
    'is kept when no contract declares it, with the view in namespace %s',
    async (namespaceId) => {
      const declared = contractOf({
        [namespaceId]: { table: { kept: table }, view: { totals: view } },
      });
      const live = contractOf({
        [namespaceId]: { table: { kept: table, totals: table, other: table } },
      });

      expect(await planned({ live, from: declared, to: declared })).toEqual(['dropTable.other']);
    },
  );

  it('is dropped when the origin declares it in the unbound namespace and the view is in public', async () => {
    const from = contractOf({ [UNBOUND_NAMESPACE_ID]: { table: { totals: table } } });
    const to = contractOf({ public: { table: { kept: table }, view: { totals: view } } });
    const live = contractOf({ public: { table: { kept: table, totals: table } } });

    expect(await planned({ live, from, to })).toEqual(['dropTable.totals']);
  });

  it('is dropped when the origin declares it in a schema the same plan renames', async () => {
    const from = contractOf({ billing: { table: { kept: table, totals: table } } });
    const to = contractOf({ finance: { table: { kept: table }, view: { totals: view } } });

    expect(
      await planned({
        live: from,
        from,
        to,
        statements: [
          {
            kind: 'rename',
            entity: 'namespace',
            from: asNamespaceId('billing'),
            to: asNamespaceId('finance'),
          },
        ],
      }),
    ).toEqual(['renameSchema.billing', 'dropTable.totals']);
  });
});
