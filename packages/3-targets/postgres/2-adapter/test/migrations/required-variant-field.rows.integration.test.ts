/**
 * A required field of a variant that shares its base's table is stored in a nullable column, so
 * the build derives a check on the base table that requires the column in that variant's rows. When
 * the check is added while such rows hold NULL, the plan fails before changing anything, names the
 * variant's field and counts only that variant's rows.
 */
import type { Contract } from '@internal/contract/types';
import { asNamespaceId, crossRef } from '@internal/contract/types';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import { createDataTypeLookup } from '@internal/framework-components/codec';
import {
  APP_SPACE_ID,
  type MigrationOperationPolicy,
  planOriginOf,
} from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  buildSqlContractFromDefinition,
  type FieldNode,
  type ModelNode,
} from '@internal/sql-contract-ts/contract-builder';
import { createPostgresBuiltinCodecLookup } from '@internal/target-postgres/codec-registry';
import { postgresDataTypes } from '@internal/target-postgres/data-types';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  controlAdapter,
  createDriver,
  createTestDatabase,
  emptySchema,
  familyInstance,
  frameworkComponents,
  type PostgresControlDriver,
  postgresTargetDescriptor,
  resetDatabase,
  synthEdges,
  testTimeout,
} from './fixtures/runner-fixtures';

const codecLookup = createPostgresBuiltinCodecLookup();
const dataTypeLookup = createDataTypeLookup(postgresDataTypes);

const DB_UPDATE: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};

const text = { codecId: 'pg/text@1' } as const;
const int4 = { codecId: 'pg/int4@1' } as const;

function field(name: string, descriptor: typeof text | typeof int4, nullable: boolean): FieldNode {
  return { fieldName: name, columnName: name, descriptor, nullable };
}

/**
 * `Task` in table `tasks`, discriminated by `type`, with `Bug` and `Chore` stored in it. Each
 * variant's fields are given with their own nullability; the base table stores each column
 * nullable, as the PSL interpreter does.
 */
function tasksContract(variants: {
  readonly Bug: readonly FieldNode[];
  readonly Chore: readonly FieldNode[];
}): Contract<SqlStorage> {
  const shared = new Map<string, FieldNode>();
  for (const variantField of [...variants.Bug, ...variants.Chore]) {
    if (!shared.has(variantField.columnName)) {
      shared.set(variantField.columnName, { ...variantField, nullable: true });
    }
  }
  const models: ModelNode[] = [
    {
      modelName: 'Task',
      tableName: 'tasks',
      fields: [field('id', int4, false), field('type', text, false), ...shared.values()],
      id: { columns: ['id'] },
      discriminator: { field: 'type' },
      variants: { bug: crossRef('Bug', 'public'), chore: crossRef('Chore', 'public') },
    },
    ...(['Bug', 'Chore'] as const).map(
      (modelName): ModelNode => ({
        modelName,
        tableName: 'tasks',
        fields: variants[modelName],
        sharesBaseTable: true,
        base: crossRef('Task', 'public'),
      }),
    ),
  ];
  return buildSqlContractFromDefinition(
    { warnings: undefined, target: postgresPack, createNamespace: postgresCreateNamespace, models },
    codecLookup,
    dataTypeLookup,
  );
}

const optionalSeverity = tasksContract({
  Bug: [field('severity', text, true)],
  Chore: [field('severity', text, true)],
});
const requiredSeverity = tasksContract({
  Bug: [field('severity', text, false)],
  Chore: [field('severity', text, true)],
});
const withRank = tasksContract({
  Bug: [field('severity', text, true), field('rank', int4, false)],
  Chore: [field('severity', text, true)],
});

const publicId = asNamespaceId('public');

describe('a required field of a variant that shares its base table', { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createTestDatabase();
  }, testTimeout);

  afterAll(async () => {
    await database?.close();
  }, testTimeout);

  beforeEach(async () => {
    driver = await createDriver(database.connectionString);
    await resetDatabase(driver);
  }, testTimeout);

  afterEach(async () => {
    await driver?.close();
  }, testTimeout);

  async function plan(from: Contract<SqlStorage> | null, to: Contract<SqlStorage>) {
    const schema =
      from === null ? emptySchema : await familyInstance.introspect({ driver, contract: from });
    const result = postgresTargetDescriptor.createPlanner(controlAdapter).plan({
      contract: to,
      schema,
      policy: from === null ? INIT_ADDITIVE_POLICY : DB_UPDATE,
      fromContract: from,
      origin: from === null ? null : planOriginOf(from),
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
    return result.plan;
  }

  async function execute(from: Contract<SqlStorage> | null, to: Contract<SqlStorage>) {
    const planned = await plan(from, to);
    return postgresTargetDescriptor.createRunner(familyInstance).execute({
      driver,
      perSpaceOptions: [
        {
          space: APP_SPACE_ID,
          plan: planned,
          migrationEdges: synthEdges(planned),
          driver,
          destinationContract: to,
          policy: DB_UPDATE,
          frameworkComponents,
        },
      ],
    });
  }

  async function seeded() {
    expect((await execute(null, optionalSeverity)).ok).toBe(true);
    await driver.query(
      `insert into "tasks" (id, type, severity) values (1, 'bug', null), (2, 'bug', 'high'), (3, 'chore', null), (4, 'chore', null)`,
    );
  }

  async function tasks(): Promise<unknown[]> {
    return (await driver.query('select id, type, severity from "tasks" order by id')).rows;
  }

  it('names the variant field and counts only its rows when the field becomes required', {
    timeout: testTimeout,
  }, async () => {
    await seeded();

    const failed = await execute(optionalSeverity, requiredSeverity);

    expect(failed.ok ? undefined : failed.failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        '1 row of "tasks" whose "type" is \'bug\' holds NULL in "severity", so it cannot become required.',
      meta: {
        rowsWithoutValue: [
          {
            field: { kind: 'field', namespaceId: publicId, model: 'Bug', field: 'severity' },
            reason: 'nullValues',
            rows: 1,
          },
        ],
      },
    });
    expect(await tasks()).toEqual([
      { id: 1, type: 'bug', severity: null },
      { id: 2, type: 'bug', severity: 'high' },
      { id: 3, type: 'chore', severity: null },
      { id: 4, type: 'chore', severity: null },
    ]);

    await driver.query(`update "tasks" set severity = 'low' where id = 1`);
    expect((await execute(optionalSeverity, requiredSeverity)).ok).toBe(true);
    await expect(
      driver.query(`insert into "tasks" (id, type, severity) values (5, 'bug', null)`),
    ).rejects.toThrow(/check constraint/);
    await driver.query(`insert into "tasks" (id, type, severity) values (6, 'chore', null)`);
    expect(await plan(requiredSeverity, requiredSeverity)).toMatchObject({ operations: [] });
  });

  it('counts the rows of the variant when a required field is added to it', {
    timeout: testTimeout,
  }, async () => {
    await seeded();

    const failed = await execute(optionalSeverity, withRank);

    expect(failed.ok ? undefined : failed.failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: {
        rowsWithoutValue: [
          {
            field: { kind: 'field', namespaceId: publicId, model: 'Bug', field: 'rank' },
            reason: 'newField',
            rows: 2,
          },
        ],
      },
    });
  });
});
