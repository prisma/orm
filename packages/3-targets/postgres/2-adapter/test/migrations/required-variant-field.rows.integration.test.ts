/**
 * A required field of a variant that shares its base's table is stored in a nullable column, so the build derives a check on the base table that requires the column in that variant's rows. When the check is added while such rows hold NULL, the plan fails before changing anything, names the variant's field and counts only that variant's rows. A `--backfill` fills each named variant's rows only.
 */
import type { Contract } from '@internal/contract/types';
import { asNamespaceId, crossRef } from '@internal/contract/types';
import type { SqlMigrationPlan } from '@internal/family-sql/control';
import { createMigrationPlan, INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import { createDataTypeLookup } from '@internal/framework-components/codec';
import {
  APP_SPACE_ID,
  type MigrationOperationPolicy,
  planOriginOf,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  buildSqlContractFromDefinition,
  type FieldNode,
  type ModelNode,
} from '@internal/sql-contract-ts/contract-builder';
import { createPostgresBuiltinCodecLookup } from '@internal/target-postgres/codec-registry';
import { postgresDataTypes } from '@internal/target-postgres/data-types';
import { FillVariantColumnCall } from '@internal/target-postgres/op-factory-call';
import postgresPack from '@internal/target-postgres/pack';
import { createPostgresMigrationPlanner } from '@internal/target-postgres/planner';
import type { PostgresPlanTargetDetails } from '@internal/target-postgres/planner-target-details';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { workspaceMigrationModule } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  controlAdapter,
  createDriver,
  createTestDatabase,
  emptySchema,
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

const codecLookup = createPostgresBuiltinCodecLookup();
const dataTypeLookup = createDataTypeLookup(postgresDataTypes);

const DB_UPDATE: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};
const MIGRATION_PLAN: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
};

const FILL_CALL =
  /variants: \{ discriminatorColumn: "type", values: \["([^"]*)"\] \}, value: placeholder\("([^"]*)"\)/g;

const text = { codecId: 'pg/text@1' } as const;
const int4 = { codecId: 'pg/int4@1' } as const;

function field(name: string, descriptor: typeof text | typeof int4, nullable: boolean): FieldNode {
  return { fieldName: name, columnName: name, descriptor, nullable };
}

/**
 * `Task` in table `table` (`tasks` unless given), discriminated by `type`, with each variant stored in it under its name in lower case. Each variant's fields are given with their own nullability; the base table stores each column nullable, as the PSL interpreter does.
 */
function tasksContract(
  variants: Readonly<Record<string, readonly FieldNode[]>>,
  table = 'tasks',
): Contract<SqlStorage> {
  const shared = new Map<string, FieldNode>();
  for (const variantField of Object.values(variants).flat()) {
    if (!shared.has(variantField.columnName)) {
      shared.set(variantField.columnName, { ...variantField, nullable: true });
    }
  }
  const models: ModelNode[] = [
    {
      modelName: 'Task',
      tableName: table,
      fields: [field('id', int4, false), field('type', text, false), ...shared.values()],
      id: { columns: ['id'] },
      discriminator: { field: 'type' },
      variants: Object.fromEntries(
        Object.keys(variants).map((name) => [name.toLowerCase(), crossRef(name, 'public')]),
      ),
    },
    ...Object.entries(variants).map(
      ([modelName, fields]): ModelNode => ({
        modelName,
        tableName: table,
        fields,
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

  async function planned(
    from: Contract<SqlStorage> | null,
    to: Contract<SqlStorage>,
    statements: readonly ResolvedMigrationStatement[] = [],
    policy: MigrationOperationPolicy = DB_UPDATE,
  ) {
    const schema =
      from === null ? emptySchema : await familyInstance.introspect({ driver, contract: from });
    const result = createPostgresMigrationPlanner(controlAdapter).plan({
      contract: to,
      schema,
      policy: from === null ? INIT_ADDITIVE_POLICY : policy,
      fromContract: from,
      origin: from === null ? null : planOriginOf(from),
      statements,
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
    return result.plan;
  }

  async function plan(from: Contract<SqlStorage> | null, to: Contract<SqlStorage>) {
    return planned(from, to);
  }

  function run(migration: SqlMigrationPlan<PostgresPlanTargetDetails>, to: Contract<SqlStorage>) {
    return postgresTargetDescriptor.createRunner(familyInstance).execute({
      driver,
      perSpaceOptions: [
        {
          space: APP_SPACE_ID,
          plan: migration,
          migrationEdges: synthEdges(migration),
          driver,
          destinationContract: to,
          policy: MIGRATION_PLAN,
          frameworkComponents,
        },
      ],
    });
  }

  async function execute(from: Contract<SqlStorage> | null, to: Contract<SqlStorage>) {
    return run(await plan(from, to), to);
  }

  /**
   * The plan of `--backfill` for each named variant field, with the value written for each variant's placeholder, as a user fills `migration.ts`.
   */
  async function backfilled(
    from: Contract<SqlStorage>,
    to: Contract<SqlStorage>,
    values: Readonly<Record<string, string>>,
  ): Promise<{
    readonly fills: readonly string[];
    readonly migration: SqlMigrationPlan<PostgresPlanTargetDetails>;
  }> {
    const statements = Object.keys(values).map(
      (model): ResolvedMigrationStatement => ({
        kind: 'backfill',
        entity: 'field',
        field: { namespaceId: publicId, model, field: 'severity' },
      }),
    );
    const result = await planned(from, to, statements, MIGRATION_PLAN);
    const fills = [
      ...result.renderTypeScript(workspaceMigrationModule.postgres).matchAll(FILL_CALL),
    ];
    const settled = await Promise.allSettled(result.operations);
    let fill = 0;
    const operations = await Promise.all(
      settled.map((entry) => {
        if (entry.status === 'fulfilled') return entry.value;
        const [, value = '', slot = ''] = fills[fill++] ?? [];
        const model = slot.split('.')[0] ?? '';
        return new FillVariantColumnCall(
          'public',
          'tasks',
          'severity',
          { discriminatorColumn: 'type', values: [value] },
          values[model] ?? '',
        ).toOp();
      }),
    );
    expect(fill).toBe(fills.length);
    return {
      fills: fills.map(([, value, slot]) => `${slot} fills ${value}`),
      migration: createMigrationPlan<PostgresPlanTargetDetails>({
        targetId: 'postgres',
        spaceId: APP_SPACE_ID,
        origin: toPlanContractInfo(from),
        destination: toPlanContractInfo(to),
        operations,
        providedInvariants: [],
      }),
    };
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

  describe('when two variants require the column', () => {
    const optional = tasksContract({
      Bug: [field('severity', text, true)],
      Epic: [field('severity', text, true)],
      Chore: [field('severity', text, true)],
    });
    const required = tasksContract({
      Bug: [field('severity', text, false)],
      Epic: [field('severity', text, false)],
      Chore: [field('severity', text, true)],
    });

    async function seededBugsAndEpics() {
      expect((await execute(null, optional)).ok).toBe(true);
      await driver.query(
        `insert into "tasks" (id, type, severity) values (1, 'bug', null), (2, 'epic', null), (3, 'chore', null)`,
      );
    }

    it('fills each named variant with its own value, in its own rows only', {
      timeout: testTimeout,
    }, async () => {
      await seededBugsAndEpics();

      const { fills, migration } = await backfilled(optional, required, {
        Bug: 'high',
        Epic: 'low',
      });

      expect(fills).toEqual(['Bug.severity:value fills bug', 'Epic.severity:value fills epic']);
      const applied = await run(migration, required);
      expect(applied.ok ? undefined : formatRunnerFailure(applied.failure)).toBeUndefined();
      expect(await tasks()).toEqual([
        { id: 1, type: 'bug', severity: 'high' },
        { id: 2, type: 'epic', severity: 'low' },
        { id: 3, type: 'chore', severity: null },
      ]);
    });

    it('stops at the check naming the variant no statement names, and changes no row', {
      timeout: testTimeout,
    }, async () => {
      await seededBugsAndEpics();

      const { fills, migration } = await backfilled(optional, required, { Bug: 'high' });

      expect(fills).toEqual(['Bug.severity:value fills bug']);
      const failed = await run(migration, required);
      expect(failed.ok ? undefined : failed.failure).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        meta: {
          rowsWithoutValue: [
            { field: { model: 'Epic', field: 'severity' }, reason: 'nullValues', rows: 1 },
          ],
        },
      });
      expect(await tasks()).toEqual([
        { id: 1, type: 'bug', severity: null },
        { id: 2, type: 'epic', severity: null },
        { id: 3, type: 'chore', severity: null },
      ]);
    });
  });

  it('changes the column type before it fills the variant rows, and adds the check after', {
    timeout: testTimeout,
  }, async () => {
    const optionalNumber = tasksContract({ Bug: [field('severity', int4, true)], Chore: [] });
    const requiredText = tasksContract({ Bug: [field('severity', text, false)], Chore: [] });
    expect((await execute(null, optionalNumber)).ok).toBe(true);

    const migration = await planned(
      optionalNumber,
      requiredText,
      [
        {
          kind: 'backfill',
          entity: 'field',
          field: { namespaceId: publicId, model: 'Bug', field: 'severity' },
        },
      ],
      MIGRATION_PLAN,
    );

    const settled = await Promise.allSettled(migration.operations);
    const kinds = settled.map((entry) =>
      entry.status === 'fulfilled' ? (entry.value.id.split('.')[0] ?? '') : 'unfilled',
    );
    expect(kinds).toEqual(['alterType', 'unfilled', 'checkConstraint']);
  });

  it('finds the check of each column when a long table name cuts their name prefixes to one', {
    timeout: testTimeout,
  }, async () => {
    const table = 'customer_subscription_events_archive';
    const optional = tasksContract(
      {
        Bug: [
          field('acceptable_client_ids_primary', text, true),
          field('acceptable_client_ids_secondary', text, true),
        ],
        Chore: [],
      },
      table,
    );
    const required = tasksContract(
      {
        Bug: [
          field('acceptable_client_ids_primary', text, false),
          field('acceptable_client_ids_secondary', text, false),
        ],
        Chore: [],
      },
      table,
    );
    expect((await execute(null, optional)).ok).toBe(true);
    await driver.query(
      `insert into "${table}" (id, type, acceptable_client_ids_primary) values (1, 'bug', 'a')`,
    );

    const failed = await execute(optional, required);

    expect(failed.ok ? undefined : failed.failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: {
        rowsWithoutValue: [
          {
            field: { model: 'Bug', field: 'acceptable_client_ids_secondary' },
            reason: 'nullValues',
            rows: 1,
          },
        ],
      },
    });
  });
});
