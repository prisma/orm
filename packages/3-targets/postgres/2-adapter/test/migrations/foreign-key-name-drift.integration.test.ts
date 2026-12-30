import { asNamespaceId, type Contract, coreHash, profileHash } from '@internal/contract/types';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import {
  APP_SPACE_ID,
  type MigrationOperationPolicy,
} from '@internal/framework-components/control';
import { SqlStorage } from '@internal/sql-contract/types';
import type { SqlSchemaIRNode } from '@internal/sql-schema-ir/types';
import { Migration as PostgresMigration } from '@internal/target-postgres/migration';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { applicationDomainOf } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  controlAdapter,
  createDriver,
  createMigrationPlan,
  createTestDatabase,
  familyInstance,
  formatRunnerFailure,
  frameworkComponents,
  type PostgresControlDriver,
  postgresTargetDescriptor,
  resetDatabase,
  synthEdges,
  testTimeout,
  toPlanContractInfo,
} from './fixtures/runner-fixtures';

const everyClass: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
};

const contract: Contract<SqlStorage> = {
  target: 'postgres',
  targetFamily: 'sql',
  profileHash: profileHash('fk-and-unique-name-drift'),
  storage: new SqlStorage({
    storageHash: coreHash('fk-and-unique-name-drift'),
    namespaces: {
      public: postgresCreateNamespace({
        id: asNamespaceId('public'),
        entries: {
          table: {
            author: {
              columns: {
                id: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false },
              },
              primaryKey: { columns: ['id'] },
              uniques: [],
              indexes: [],
              foreignKeys: [],
            },
            post: {
              columns: {
                id: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false },
                authorId: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: true },
                slug: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false },
              },
              primaryKey: { columns: ['id'] },
              uniques: [{ columns: ['slug'] }],
              indexes: [],
              foreignKeys: [
                {
                  source: {
                    namespaceId: asNamespaceId('public'),
                    tableName: 'post',
                    columns: ['authorId'],
                  },
                  target: {
                    namespaceId: asNamespaceId('public'),
                    tableName: 'author',
                    columns: ['id'],
                  },
                },
              ],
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

async function planAndApply(
  driver: PostgresControlDriver,
  schema: SqlSchemaIRNode,
  policy: MigrationOperationPolicy,
  targetContract: Contract<SqlStorage> = contract,
): Promise<{ readonly sql: readonly string[] }> {
  const planned = postgresTargetDescriptor.createPlanner(controlAdapter).plan({
    contract: targetContract,
    schema,
    policy,
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  if (planned.kind !== 'success') throw new Error(JSON.stringify(planned, null, 2));
  const ops = await Promise.all(planned.plan.operations);
  const result = await postgresTargetDescriptor.createRunner(familyInstance).execute({
    driver,
    perSpaceOptions: [
      {
        space: APP_SPACE_ID,
        plan: planned.plan,
        migrationEdges: synthEdges(planned.plan),
        driver,
        destinationContract: targetContract,
        policy,
        frameworkComponents,
      },
    ],
  });
  if (!result.ok) throw new Error(formatRunnerFailure(result.failure));
  return {
    sql: ops.flatMap((op) => op.execute.map((step) => step.sql)),
  };
}

async function verify(
  driver: PostgresControlDriver,
  strict: boolean,
  targetContract: Contract<SqlStorage> = contract,
) {
  const schema = await familyInstance.introspect({ driver, contract: targetContract });
  return familyInstance.verifySchema({
    contract: targetContract,
    schema,
    strict,
    frameworkComponents,
  });
}

async function constraintNamesOfKind(
  driver: PostgresControlDriver,
  contype: 'f' | 'u',
): Promise<string[]> {
  const result = await driver.query<{ conname: string }>(
    `SELECT conname FROM pg_constraint WHERE contype = $1 AND conrelid = 'public.post'::regclass ORDER BY conname`,
    [contype],
  );
  return result.rows.map((row) => row.conname);
}

describe('foreign key and unique constraint name drift', { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver | undefined;

  beforeAll(async () => {
    database = await createTestDatabase();
  }, testTimeout);

  afterAll(async () => {
    if (database) await database.close();
  }, testTimeout);

  beforeEach(async () => {
    driver = await createDriver(database.connectionString);
    await resetDatabase(driver);
    const empty = postgresTargetDescriptor.migrations.contractToSchema(
      null,
      frameworkComponents,
    ) as SqlSchemaIRNode;
    await planAndApply(driver, empty, INIT_ADDITIVE_POLICY);
  }, testTimeout);

  afterEach(async () => {
    if (driver) {
      await driver.close();
      driver = undefined;
    }
  }, testTimeout);

  describe('foreign key renamed away from the default name', () => {
    beforeEach(async () => {
      await driver!.query(
        'ALTER TABLE "public"."post" RENAME CONSTRAINT "post_authorId_fkey" TO "post_authorRef_fkey"',
      );
    }, testTimeout);

    it('fails verification in both strict and non-strict mode', {
      timeout: testTimeout,
    }, async () => {
      for (const strict of [true, false]) {
        const result = await verify(driver!, strict);
        expect(result.ok).toBe(false);
        expect(result.schema.issues).toEqual([
          expect.objectContaining({
            path: ['database', 'public', 'post', 'foreign-key:authorId->public.author(id)'],
            expected: expect.objectContaining({ name: 'post_authorId_fkey' }),
            actual: expect.objectContaining({ name: 'post_authorRef_fkey' }),
          }),
        ]);
      }
    });

    it('db update renames the foreign key constraint and verification then passes', {
      timeout: testTimeout,
    }, async () => {
      const liveSchema = await familyInstance.introspect({ driver: driver!, contract });
      const applied = await planAndApply(driver!, liveSchema, everyClass);

      expect(applied.sql).toEqual([
        'ALTER TABLE "public"."post" RENAME CONSTRAINT "post_authorRef_fkey" TO "post_authorId_fkey"',
      ]);
      expect(await constraintNamesOfKind(driver!, 'f')).toEqual(['post_authorId_fkey']);
      const result = await verify(driver!, true);
      expect(result.ok).toBe(true);
      expect(result.schema.issues).toEqual([]);
    });

    it('a hand-written renameConstraint fixes the foreign key name and verification then passes', {
      timeout: testTimeout,
    }, async () => {
      class FixForeignKeyName extends PostgresMigration {
        override readonly controlAdapter = controlAdapter;
        override get operations() {
          return [
            this.renameConstraint({
              schema: 'public',
              table: 'post',
              kind: 'foreignKey',
              from: 'post_authorRef_fkey',
              to: 'post_authorId_fkey',
            }),
          ];
        }
      }
      const ops = await Promise.all(new FixForeignKeyName().operations);
      const plan = createMigrationPlan({
        targetId: 'postgres',
        spaceId: APP_SPACE_ID,
        origin: null,
        destination: toPlanContractInfo(contract),
        operations: ops,
        providedInvariants: [],
      });
      const executeResult = await postgresTargetDescriptor.createRunner(familyInstance).execute({
        driver: driver!,
        perSpaceOptions: [
          {
            space: APP_SPACE_ID,
            plan,
            migrationEdges: synthEdges(plan),
            driver: driver!,
            destinationContract: contract,
            policy: everyClass,
            frameworkComponents,
          },
        ],
      });
      if (!executeResult.ok) throw new Error(formatRunnerFailure(executeResult.failure));

      expect(await constraintNamesOfKind(driver!, 'f')).toEqual(['post_authorId_fkey']);
      const result = await verify(driver!, true);
      expect(result.ok).toBe(true);
      expect(result.schema.issues).toEqual([]);
    });
  });

  describe('unique constraint renamed away from the default name', () => {
    beforeEach(async () => {
      await driver!.query(
        'ALTER TABLE "public"."post" RENAME CONSTRAINT "post_slug_key" TO "post_slugRef_key"',
      );
    }, testTimeout);

    it('fails verification in both strict and non-strict mode', {
      timeout: testTimeout,
    }, async () => {
      for (const strict of [true, false]) {
        const result = await verify(driver!, strict);
        expect(result.ok).toBe(false);
        expect(result.schema.issues).toEqual([
          expect.objectContaining({
            path: ['database', 'public', 'post', 'unique:slug'],
            expected: expect.objectContaining({ name: 'post_slug_key' }),
            actual: expect.objectContaining({ name: 'post_slugRef_key' }),
          }),
        ]);
      }
    });

    it('db update renames the unique constraint and verification then passes', {
      timeout: testTimeout,
    }, async () => {
      const liveSchema = await familyInstance.introspect({ driver: driver!, contract });
      const applied = await planAndApply(driver!, liveSchema, everyClass);

      expect(applied.sql).toEqual([
        'ALTER TABLE "public"."post" RENAME CONSTRAINT "post_slugRef_key" TO "post_slug_key"',
      ]);
      expect(await constraintNamesOfKind(driver!, 'u')).toEqual(['post_slug_key']);
      const result = await verify(driver!, true);
      expect(result.ok).toBe(true);
      expect(result.schema.issues).toEqual([]);
    });

    it('a hand-written renameConstraint fixes the unique constraint name and verification then passes', {
      timeout: testTimeout,
    }, async () => {
      class FixUniqueName extends PostgresMigration {
        override readonly controlAdapter = controlAdapter;
        override get operations() {
          return [
            this.renameConstraint({
              schema: 'public',
              table: 'post',
              kind: 'unique',
              from: 'post_slugRef_key',
              to: 'post_slug_key',
            }),
          ];
        }
      }
      const ops = await Promise.all(new FixUniqueName().operations);
      const plan = createMigrationPlan({
        targetId: 'postgres',
        spaceId: APP_SPACE_ID,
        origin: null,
        destination: toPlanContractInfo(contract),
        operations: ops,
        providedInvariants: [],
      });
      const executeResult = await postgresTargetDescriptor.createRunner(familyInstance).execute({
        driver: driver!,
        perSpaceOptions: [
          {
            space: APP_SPACE_ID,
            plan,
            migrationEdges: synthEdges(plan),
            driver: driver!,
            destinationContract: contract,
            policy: everyClass,
            frameworkComponents,
          },
        ],
      });
      if (!executeResult.ok) throw new Error(formatRunnerFailure(executeResult.failure));

      expect(await constraintNamesOfKind(driver!, 'u')).toEqual(['post_slug_key']);
      const result = await verify(driver!, true);
      expect(result.ok).toBe(true);
      expect(result.schema.issues).toEqual([]);
    });
  });

  describe('explicit foreign-key and unique names over 63 bytes', () => {
    const longFkName = 'post_explicit_foreign_key_name_exceeding_sixty_three_bytes_1234567890';
    const longUniqueName = 'post_explicit_unique_constraint_name_exceeding_sixty_three_bytes_12345';
    const overlongContract: Contract<SqlStorage> = {
      target: 'postgres',
      targetFamily: 'sql',
      profileHash: profileHash('fk-and-unique-overlong-names'),
      storage: new SqlStorage({
        storageHash: coreHash('fk-and-unique-overlong-names'),
        namespaces: {
          public: postgresCreateNamespace({
            id: asNamespaceId('public'),
            entries: {
              table: {
                author: {
                  columns: {
                    id: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false },
                  },
                  primaryKey: { columns: ['id'] },
                  uniques: [],
                  indexes: [],
                  foreignKeys: [],
                },
                post: {
                  columns: {
                    id: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false },
                    authorId: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: true },
                    slug: { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false },
                  },
                  primaryKey: { columns: ['id'] },
                  uniques: [{ columns: ['slug'], name: longUniqueName }],
                  indexes: [],
                  foreignKeys: [
                    {
                      source: {
                        namespaceId: asNamespaceId('public'),
                        tableName: 'post',
                        columns: ['authorId'],
                      },
                      target: {
                        namespaceId: asNamespaceId('public'),
                        tableName: 'author',
                        columns: ['id'],
                      },
                      name: longFkName,
                    },
                  ],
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

    it('verifies cleanly and plans no follow-up rename after apply', {
      timeout: testTimeout,
    }, async () => {
      await resetDatabase(driver!);
      const empty = postgresTargetDescriptor.migrations.contractToSchema(
        null,
        frameworkComponents,
      ) as SqlSchemaIRNode;
      await planAndApply(driver!, empty, INIT_ADDITIVE_POLICY, overlongContract);

      expect(await constraintNamesOfKind(driver!, 'f')).toEqual([longFkName.slice(0, 63)]);
      expect(await constraintNamesOfKind(driver!, 'u')).toEqual([longUniqueName.slice(0, 63)]);

      for (const strict of [true, false]) {
        const verified = await verify(driver!, strict, overlongContract);
        expect(verified.ok).toBe(true);
        expect(verified.schema.issues).toEqual([]);
      }

      const liveSchema = await familyInstance.introspect({
        driver: driver!,
        contract: overlongContract,
      });
      const followup = postgresTargetDescriptor.createPlanner(controlAdapter).plan({
        contract: overlongContract,
        schema: liveSchema,
        policy: everyClass,
        fromContract: null,
        origin: null,
        statements: [],
        frameworkComponents,
        spaceId: APP_SPACE_ID,
        snapshotsImportPath: '../../snapshots',
      });
      expect(followup.kind).toBe('success');
      if (followup.kind === 'success') {
        expect(followup.plan.operations).toEqual([]);
      }
    });
  });
});
