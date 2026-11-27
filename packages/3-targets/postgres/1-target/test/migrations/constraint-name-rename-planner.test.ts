/**
 * An otherwise unchanged primary key or foreign key is renamed when the name
 * the end contract gives it (stated, or derived when unnamed) differs from the
 * start contract's: `db verify` does not compare names, so without the rename
 * the database would keep the old name while the contract states the new one.
 */
import { type Contract, coreHash, profileHash } from '@internal/contract/types';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import { APP_SPACE_ID, type MigrationOperationClass } from '@internal/framework-components/control';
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

const ALL_CLASSES: readonly MigrationOperationClass[] = ['additive', 'widening', 'destructive'];

interface Names {
  readonly primaryKey?: string;
  readonly foreignKey?: string;
  readonly unique?: string;
  readonly primaryKeyColumns?: readonly string[];
  readonly authorPrimaryKeyColumns?: readonly string[];
}

function buildContract(names: Names): Contract<SqlStorage> {
  const hash = `stated-names-${JSON.stringify(names)}`;
  const schema = new PostgresSchema({
    id: 'public',
    entries: {
      table: {
        author: new StorageTable({
          columns: {
            id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false },
            email: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false },
          },
          primaryKey: { columns: names.authorPrimaryKeyColumns ?? ['id'] },
          foreignKeys: [],
          uniques: names.authorPrimaryKeyColumns === undefined ? [] : [{ columns: ['id'] }],
          indexes: [],
        }),
        post: new StorageTable({
          columns: {
            id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false },
            slug: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false },
            author_id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false },
          },
          primaryKey: {
            columns: names.primaryKeyColumns ?? ['id'],
            ...(names.primaryKey === undefined ? {} : { name: names.primaryKey }),
          },
          foreignKeys: [
            {
              source: { namespaceId: 'public', tableName: 'post', columns: ['author_id'] },
              target: { namespaceId: 'public', tableName: 'author', columns: ['id'] },
              ...(names.foreignKey === undefined ? {} : { name: names.foreignKey }),
            },
          ],
          uniques: [
            { columns: ['slug'], ...(names.unique === undefined ? {} : { name: names.unique }) },
          ],
          indexes: [],
        }),
      },
    },
  });
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash(hash),
    storage: new SqlStorage({ storageHash: coreHash(hash), namespaces: { public: schema } }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: {},
    extensions: {},
    meta: {},
  };
}

async function plannedOperations(
  from: Contract<SqlStorage>,
  to: Contract<SqlStorage>,
  allowed: readonly MigrationOperationClass[] = ALL_CLASSES,
) {
  const result = createPostgresMigrationPlanner(stubLowerer).plan({
    contract: to,
    schema: postgresContractToSchema(from, postgresTypeComponents),
    policy: { allowedOperationClasses: [...allowed] },
    fromContract: from,
    origin: null,
    statements: [],
    frameworkComponents: postgresTypeComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error(JSON.stringify(result));
  const operations = await Promise.all(result.plan.operations);
  return operations.map((operation) => ({ id: operation.id, label: operation.label }));
}

describe('a stated constraint name that changes', () => {
  it('renames the primary key once', async () => {
    expect(
      await plannedOperations(
        buildContract({ primaryKey: 'post_primary' }),
        buildContract({ primaryKey: 'post_key' }),
      ),
    ).toEqual([
      {
        id: 'primaryKey.public.post.post_primary.rename',
        label: 'Rename primary key "post_primary" to "post_key" on "post"',
      },
    ]);
  });

  it('renames the foreign key once', async () => {
    expect(
      await plannedOperations(
        buildContract({ foreignKey: 'post_author_link' }),
        buildContract({ foreignKey: 'post_written_by' }),
      ),
    ).toEqual([
      {
        id: 'foreignKey.public.post.post_author_link.rename',
        label: 'Rename foreign key "post_author_link" to "post_written_by" on "post"',
      },
    ]);
  });

  it('renames the unique constraint once', async () => {
    expect(
      await plannedOperations(
        buildContract({ unique: 'post_slug_unique' }),
        buildContract({ unique: 'post_slug_once' }),
      ),
    ).toEqual([
      {
        id: 'unique.public.post.post_slug_unique.rename',
        label: 'Rename unique constraint "post_slug_unique" to "post_slug_once" on "post"',
      },
    ]);
  });

  it('plans nothing when the stated names stay the same', async () => {
    const contract = buildContract({ primaryKey: 'post_primary', foreignKey: 'post_author_link' });
    expect(await plannedOperations(contract, contract)).toEqual([]);
  });

  it('renames a primary key from the derived name to the name the end contract starts stating', async () => {
    expect(
      await plannedOperations(buildContract({}), buildContract({ primaryKey: 'post_primary' })),
    ).toEqual([
      {
        id: 'primaryKey.public.post.post_pkey.rename',
        label: 'Rename primary key "post_pkey" to "post_primary" on "post"',
      },
    ]);
  });

  it('renames a foreign key back to the derived name when the end contract stops stating one', async () => {
    expect(
      await plannedOperations(buildContract({ foreignKey: 'post_author_link' }), buildContract({})),
    ).toEqual([
      {
        id: 'foreignKey.public.post.post_author_link.rename',
        label: 'Rename foreign key "post_author_link" to "post_author_id_fkey" on "post"',
      },
    ]);
  });

  it('plans nothing when the end contract states the derived name', async () => {
    expect(
      await plannedOperations(buildContract({}), buildContract({ primaryKey: 'post_pkey' })),
    ).toEqual([]);
  });

  it('plans no rename without the widening allowance', async () => {
    expect(
      await plannedOperations(
        buildContract({ primaryKey: 'post_primary' }),
        buildContract({ primaryKey: 'post_key' }),
        ['additive'],
      ),
    ).toEqual([]);
  });

  it('drops a primary key whose columns change and adds the new one under the end name', async () => {
    expect(
      await plannedOperations(
        buildContract({ primaryKey: 'post_primary' }),
        buildContract({ primaryKey: 'post_key', primaryKeyColumns: ['id', 'slug'] }),
      ),
    ).toEqual([
      { id: 'dropConstraint.post.post_primary', label: 'Drop constraint "post_primary" on "post"' },
      { id: 'primaryKey.post.post_key', label: 'Add primary key on "post"' },
    ]);
  });

  it('adds back under its end name, and does not rename, a foreign key dropped for a primary key change', async () => {
    const operations = await plannedOperations(
      buildContract({ foreignKey: 'post_author_link' }),
      buildContract({ foreignKey: 'post_written_by', authorPrimaryKeyColumns: ['id', 'email'] }),
    );

    expect(operations.filter((operation) => operation.label.includes('post_'))).toEqual([
      {
        id: 'dropConstraint.post.post_author_link',
        label: 'Drop constraint "post_author_link" on "post"',
      },
      {
        id: 'foreignKey.post.post_written_by',
        label: 'Add foreign key "post_written_by" on "post"',
      },
    ]);
  });
});
