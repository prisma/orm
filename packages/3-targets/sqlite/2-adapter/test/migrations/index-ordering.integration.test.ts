import {
  type Contract,
  coreHash,
  profileHash,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { SqlStorage, type StorageColumn } from '@internal/sql-contract/types';
import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { applicationDomainOf, timeouts } from '@repo/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_CLASSES, integer } from './fixtures/recreate-contracts';
import {
  controlAdapter,
  createTestDatabase,
  familyInstance,
  formatRunnerFailure,
  frameworkComponents,
  sqliteTargetDescriptor,
  synthEdges,
  type TestDatabase,
} from './fixtures/runner-fixtures';

const ORDERED: Readonly<Record<string, readonly IndexColumn[]>> = {
  Post_desc_idx: [{ name: 'createdAt', direction: 'desc' }],
  Post_asc_idx: [{ name: 'score', direction: 'asc' }],
  Post_mixed_idx: [
    'userId',
    { name: 'createdAt', direction: 'desc' },
    { name: 'score', direction: 'asc' },
  ],
};

const UNORDERED: Readonly<Record<string, readonly IndexColumn[]>> = {
  Post_desc_idx: ['createdAt'],
  Post_asc_idx: ['score'],
  Post_mixed_idx: ['userId', 'createdAt', 'score'],
};

function postContract(
  seed: string,
  indexes: Readonly<Record<string, readonly IndexColumn[]>>,
  score: StorageColumn = integer,
  unique: ReadonlySet<string> = new Set(),
): Contract<SqlStorage> {
  return {
    target: 'sqlite',
    targetFamily: 'sql',
    profileHash: profileHash('index-ordering'),
    storage: new SqlStorage({
      storageHash: coreHash(seed),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            table: {
              Post: {
                columns: { id: integer, userId: integer, createdAt: integer, score },
                primaryKey: { columns: ['id'] },
                uniques: [],
                indexes: Object.entries(indexes).map(([name, columns]) => ({
                  name,
                  columns,
                  unique: unique.has(name),
                })),
                foreignKeys: [],
              },
            },
          },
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

const ordered = postContract('ordered', ORDERED);
const unordered = postContract('unordered', UNORDERED);
const orderedWithScoreDefault = postContract('ordered-score-default', ORDERED, {
  ...integer,
  default: { kind: 'literal', value: '0' },
});

const UNIQUE_MIXED = new Set(['Post_mixed_idx']);
const uniqueOrdered = postContract('unique-ordered', ORDERED, integer, UNIQUE_MIXED);
const uniqueOrderedWithScoreDefault = postContract(
  'unique-ordered-score-default',
  ORDERED,
  { ...integer, default: { kind: 'literal', value: '0' } },
  UNIQUE_MIXED,
);

const STORED_ORDERED = [
  { name: 'Post_asc_idx', sql: 'CREATE INDEX "Post_asc_idx" ON "Post" ("score" ASC)' },
  { name: 'Post_desc_idx', sql: 'CREATE INDEX "Post_desc_idx" ON "Post" ("createdAt" DESC)' },
  {
    name: 'Post_mixed_idx',
    sql: 'CREATE INDEX "Post_mixed_idx" ON "Post" ("userId", "createdAt" DESC, "score" ASC)',
  },
];

describe('ordered index columns on SQLite', { timeout: timeouts.databaseOperation }, () => {
  let testDb: TestDatabase;

  afterEach(() => {
    testDb?.cleanup();
  });

  async function plan(to: Contract<SqlStorage>) {
    const result = sqliteTargetDescriptor.createPlanner(controlAdapter).plan({
      contract: to,
      schema: await familyInstance.introspect({ driver: testDb.driver, contract: to }),
      policy: ALL_CLASSES,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
    return result.plan;
  }

  async function planAndApply(contract: Contract<SqlStorage>): Promise<readonly string[]> {
    const planned = await plan(contract);
    const { driver } = testDb;
    const result = await sqliteTargetDescriptor.createRunner(familyInstance).execute({
      driver,
      perSpaceOptions: [
        {
          space: APP_SPACE_ID,
          plan: planned,
          migrationEdges: synthEdges(planned),
          driver,
          destinationContract: contract,
          policy: ALL_CLASSES,
          frameworkComponents,
        },
      ],
    });
    if (!result.ok) throw new Error(formatRunnerFailure(result.failure));
    return (await Promise.all(planned.operations)).map((operation) => operation.label);
  }

  async function verify(contract: Contract<SqlStorage>): Promise<true | readonly string[]> {
    const verified = familyInstance.verifySchema({
      contract,
      schema: await familyInstance.introspect({ driver: testDb.driver, contract }),
      strict: true,
      frameworkComponents,
    });
    if (verified.ok) return true;
    return [...JSON.stringify(verified).matchAll(/index:[A-Za-z_]+/g)]
      .map(([path]) => path)
      .filter((path, at, paths) => paths.indexOf(path) === at)
      .sort();
  }

  async function storedIndexes() {
    return (
      await testDb.driver.query(
        "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'Post' AND sql IS NOT NULL ORDER BY name",
      )
    ).rows;
  }

  it('creates ASC, DESC and mixed indexes as the contract orders them, which verify, plan nothing more, and differ from a contract without the order', async () => {
    testDb = await createTestDatabase();
    await planAndApply(ordered);
    expect({
      stored: await storedIndexes(),
      verified: await verify(ordered),
      planAgain: (await plan(ordered)).operations.length,
      withoutOrder: await verify(unordered),
    }).toEqual({
      stored: STORED_ORDERED,
      verified: true,
      planAgain: 0,
      withoutOrder: ['index:Post_desc_idx', 'index:Post_mixed_idx'],
    });
  });

  it('reports a DESC index created by hand as different from the ascending index of that name in the contract', async () => {
    testDb = await createTestDatabase();
    await planAndApply(unordered);
    await testDb.driver.query('DROP INDEX "Post_desc_idx"');
    await testDb.driver.query('CREATE INDEX "Post_desc_idx" ON "Post" ("createdAt" DESC)');
    expect({
      stored: (await storedIndexes()).filter((row) => row['name'] === 'Post_desc_idx'),
      verified: await verify(unordered),
    }).toEqual({
      stored: [
        {
          name: 'Post_desc_idx',
          sql: 'CREATE INDEX "Post_desc_idx" ON "Post" ("createdAt" DESC)',
        },
      ],
      verified: ['index:Post_desc_idx'],
    });
  });

  it('keeps the order of each index through a table recreation', async () => {
    testDb = await createTestDatabase();
    await planAndApply(ordered);
    const applied = await planAndApply(orderedWithScoreDefault);
    expect({
      applied,
      stored: await storedIndexes(),
      verified: await verify(orderedWithScoreDefault),
      planAgain: (await plan(orderedWithScoreDefault)).operations.length,
    }).toEqual({
      applied: ['Recreate table Post'],
      stored: STORED_ORDERED,
      verified: true,
      planAgain: 0,
    });
  });

  it('creates a unique ordered index that refuses a duplicate row, verifies, and stays unique through a table recreation', async () => {
    testDb = await createTestDatabase();
    await planAndApply(uniqueOrdered);
    const created = {
      stored: (await storedIndexes()).filter((row) => row['name'] === 'Post_mixed_idx'),
      verified: await verify(uniqueOrdered),
      planAgain: (await plan(uniqueOrdered)).operations.length,
    };
    const applied = await planAndApply(uniqueOrderedWithScoreDefault);
    await testDb.driver.query(
      'INSERT INTO "Post" ("id", "userId", "createdAt", "score") VALUES (1, 1, 1, 1)',
    );
    await expect(
      testDb.driver.query(
        'INSERT INTO "Post" ("id", "userId", "createdAt", "score") VALUES (2, 1, 1, 1)',
      ),
    ).rejects.toThrow('UNIQUE constraint failed');
    expect({
      created,
      applied,
      verified: await verify(uniqueOrderedWithScoreDefault),
      withoutUnique: await verify(orderedWithScoreDefault),
    }).toEqual({
      created: {
        stored: [
          {
            name: 'Post_mixed_idx',
            sql: 'CREATE UNIQUE INDEX "Post_mixed_idx" ON "Post" ("userId", "createdAt" DESC, "score" ASC)',
          },
        ],
        verified: true,
        planAgain: 0,
      },
      applied: ['Recreate table Post'],
      verified: true,
      withoutUnique: ['index:Post_mixed_idx'],
    });
  });
});
