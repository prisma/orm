/**
 * The index on the wrapper through the path `migration plan` and `db migrate` take. The planner writes the extensions, the table and the index in one migration; the user adds a raw SQL step that creates the wrapper between the extension and the index. Without it, the migration fails at the index and rolls back.
 */

import postgresAdapterDescriptor from '@internal/adapter-postgres/control';
import postgresDriverDescriptor from '@internal/driver-postgres/control';
import sqlFamilyDescriptor from '@internal/family-sql/control';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import {
  APP_SPACE_ID,
  createControlStack,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import { rawSql } from '@internal/postgres/migration';
import postgresTargetDescriptor from '@internal/target-postgres/control';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import unaccentDescriptor from '../src/exports/control';
import { personContract } from './fixtures/contract';

const createImmutableUnaccent = rawSql({
  id: 'function.immutable_unaccent',
  label: 'Create function "immutable_unaccent"',
  operationClass: 'additive',
  target: { id: 'postgres' },
  precheck: [
    {
      description: 'function "immutable_unaccent" does not exist',
      sql: "SELECT to_regprocedure('immutable_unaccent(text)') IS NULL",
    },
  ],
  execute: [
    {
      description: 'create function "immutable_unaccent"',
      sql: `CREATE FUNCTION immutable_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  RETURN unaccent('unaccent'::regdictionary, $1)`,
    },
  ],
  postcheck: [
    {
      description: 'function "immutable_unaccent" exists',
      sql: "SELECT to_regprocedure('immutable_unaccent(text)') IS NOT NULL",
    },
  ],
});

const contract = personContract({ extension: true, trigram: true, unaccentIndex: true });

const controlStack = createControlStack({
  family: sqlFamilyDescriptor,
  target: postgresTargetDescriptor,
  adapter: postgresAdapterDescriptor,
  driver: postgresDriverDescriptor,
  extensions: [unaccentDescriptor],
});
const familyInstance = sqlFamilyDescriptor.create(controlStack);
const controlAdapter = postgresAdapterDescriptor.create(controlStack);
const frameworkComponents = [
  postgresTargetDescriptor,
  postgresAdapterDescriptor,
  postgresDriverDescriptor,
  unaccentDescriptor,
] as const;

describe('the index on the wrapper through a planned migration', { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let driver: Awaited<ReturnType<typeof postgresDriverDescriptor.create>>;

  beforeEach(async () => {
    database = await createDevDatabase();
    driver = await postgresDriverDescriptor.create(database.connectionString);
    const prismaTables = await applyInstalledContractSpace({
      spaceId: PRISMA_CONTRACT_SPACE_ID,
      contractSpace: postgresTargetDescriptor.contractSpace!,
      driver,
      familyInstance,
      migrations: postgresTargetDescriptor.migrations,
      frameworkComponents,
    });
    if (!prismaTables.ok) expect.unreachable(JSON.stringify(prismaTables.failure, null, 2));
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await driver?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  async function plan() {
    const result = postgresTargetDescriptor.createPlanner(controlAdapter).plan({
      contract,
      schema: await familyInstance.introspect({ driver, contract }),
      policy: INIT_ADDITIVE_POLICY,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (result.kind !== 'success') expect.unreachable(JSON.stringify(result, null, 2));
    return result.plan;
  }

  async function apply(planned: Awaited<ReturnType<typeof plan>>) {
    return postgresTargetDescriptor.createRunner(familyInstance).execute({
      driver,
      perSpaceOptions: [
        {
          space: APP_SPACE_ID,
          plan: planned,
          migrationEdges: [
            buildFabricatedMigrationEdge({
              currentSignatureStorageHash: planned.origin?.storageHash,
              destinationStorageHash: planned.destination.storageHash,
              operationCount: planned.operations.length,
            }),
          ],
          driver,
          destinationContract: contract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents,
          strictVerification: true,
        },
      ],
    });
  }

  it('creates the index when a raw SQL step creates the wrapper after the extension, and plans nothing more', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    const planned = await plan();
    const planOperations = await Promise.all(planned.operations);
    const afterExtension =
      planOperations.findIndex((operation) => operation.id === 'extension.unaccent') + 1;
    const operations = [
      ...planOperations.slice(0, afterExtension),
      createImmutableUnaccent,
      ...planOperations.slice(afterExtension),
    ];
    const applied = await apply({
      targetId: planned.targetId,
      spaceId: planned.spaceId,
      origin: planned.origin ?? null,
      destination: planned.destination,
      providedInvariants: planned.providedInvariants,
      operations,
    });
    if (!applied.ok) expect.unreachable(JSON.stringify(applied.failure, null, 2));
    const { rows } = await driver.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE tablename = 'person' AND indexname <> 'person_pkey'",
    );

    expect({
      order: operations.map((operation) => operation.id),
      indexes: rows.map((row) => row.indexdef),
      replanned: (await plan()).operations,
    }).toEqual({
      order: [
        'extension.pg_trgm',
        'extension.unaccent',
        'function.immutable_unaccent',
        'table.person',
        expect.stringMatching(/^index\.person\.person_name_unaccent_[0-9a-f]{8}$/),
      ],
      indexes: [
        expect.stringMatching(
          /^CREATE INDEX "?person_name_unaccent_[0-9a-f]{8}"? ON public\.person USING gin \(immutable_unaccent\(name\) gin_trgm_ops\)$/,
        ),
      ],
      replanned: [],
    });
  });

  it('fails at the index without the raw SQL step, and rolls back', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    const applied = await apply(await plan());
    const { rows } = await driver.query("SELECT 1 FROM pg_tables WHERE tablename = 'person'");

    if (applied.ok)
      expect.unreachable('the migration created an index on a function that does not exist');

    expect({
      why: applied.failure.why,
      sqlState: applied.failure.meta?.['sqlState'],
      databaseUnchanged: applied.failure.meta?.['databaseUnchanged'],
      tables: rows,
    }).toEqual({
      why: expect.stringContaining('function immutable_unaccent(text) does not exist'),
      sqlState: '42883',
      databaseUnchanged: true,
      tables: [],
    });
  });
});
