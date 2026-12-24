import type { MigrationPlanOperation } from '@internal/framework-components/control';
import { writeRef } from '@internal/migration-tools/refs';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createOfflineProject,
  dataOp,
  type OfflineProject,
  removeOfflineProjects,
  seedContractSnapshot,
  seedMigrationPackage,
} from './fixtures/offline-project';
import {
  driverConfig,
  fakeDatabase,
  HASH_HEAD,
  harness,
  projectWithOneMigration,
} from './fixtures/status-database';

afterEach(removeOfflineProjects);

const FILL = '20260102T0000_fill_values';
const SKIPPED_CODES = [
  'MIGRATION.DATA_CHANGE_NOT_REQUIRED',
  'MIGRATION.DATA_CHANGE_WITHOUT_INVARIANT',
];

const { invariantId: _, ...DATA_OP_WITHOUT_ID } = {
  ...dataOp('values-filled'),
} as MigrationPlanOperation & { invariantId?: string };

const RULE =
  'It starts and ends at the same contract, so `db migrate` runs it only when the ref it goes to requires an invariant the migration provides.';

async function projectWithDataMigration(
  ops: readonly MigrationPlanOperation[] = [dataOp('values-filled')],
): Promise<OfflineProject> {
  const project = await projectWithOneMigration();
  await seedContractSnapshot({ migrationsDir: project.migrationsDir, storageHash: HASH_HEAD });
  await seedMigrationPackage({
    appMigrationsDir: project.appMigrationsDir,
    dirName: FILL,
    from: HASH_HEAD,
    to: HASH_HEAD,
    ops,
  });
  return project;
}

function ref(project: OfflineProject, name: string, invariants: readonly string[]) {
  return writeRef(join(project.appMigrationsDir, 'refs'), name, { hash: HASH_HEAD, invariants });
}

async function run(
  project: OfflineProject,
  argv: readonly string[],
  recorded: readonly string[] | 'empty database' = [],
) {
  const db = fakeDatabase({
    signatures:
      recorded === 'empty database'
        ? new Map()
        : new Map([['app', { storageHash: HASH_HEAD, invariants: recorded }]]),
  });
  const result = await harness(driverConfig(project, db)).run([...argv, '--json'], {
    cwd: project.dir,
  });
  expect(result.exitCode, result.stdout).toBe(0);
  return (result.envelope?.diagnostics ?? []).filter(({ code }) => SKIPPED_CODES.includes(code));
}

function commandsOf(diagnostic: Diagnostic | undefined) {
  return diagnostic?.nextActions.flatMap(({ command }) => (command === undefined ? [] : [command]));
}

describe('migration ref set with a migration that changes only data', () => {
  it('warns that a deploy to the ref does not run it, with the command that makes it run', async () => {
    const project = await projectWithDataMigration();

    expect(await run(project, ['migration', 'ref', 'set', 'production', FILL])).toEqual([
      {
        code: 'MIGRATION.DATA_CHANGE_NOT_REQUIRED',
        severity: 'warn',
        summary: `\`db migrate --to production\` does not run migration ${FILL}`,
        why: `${RULE} Ref \`production\` does not require "values-filled".`,
        nextActions: [
          {
            kind: 'run-command',
            label: 'Make ref `production` require it, so deploys to `production` run it',
            command: 'prisma-test migration ref invariant add production values-filled',
          },
        ],
        meta: { dirName: FILL, invariants: ['values-filled'], ref: { name: 'production' } },
      },
    ]);
  });

  it('prints a command that silences the warning when it is run', async () => {
    const project = await projectWithDataMigration();
    const setRef = ['migration', 'ref', 'set', 'production', FILL];
    const [warning] = await run(project, setRef);
    const [command = ''] = commandsOf(warning) ?? [];

    await run(project, command.split(' ').slice(1));

    expect(await run(project, setRef)).toEqual([]);
  });

  it('says how to give it an id when its data change has none', async () => {
    const project = await projectWithDataMigration([DATA_OP_WITHOUT_ID]);
    const migrationTs = `migrations/app/${FILL}/migration.ts`;

    const [warning] = await run(project, ['migration', 'ref', 'set', 'production', FILL]);

    expect(warning).toMatchObject({
      code: 'MIGRATION.DATA_CHANGE_WITHOUT_INVARIANT',
      severity: 'warn',
      why: `${RULE} It provides none, because its data operation has no \`invariantId\`.`,
    });
    expect(warning?.nextActions[0]).toMatchObject({
      kind: 'edit-file',
      label: expect.stringContaining(migrationTs),
    });
    expect(commandsOf(warning)).toEqual([
      `node "${migrationTs}"`,
      'prisma-test migration ref invariant add production <invariantId>',
    ]);
  });

  it.each([
    ['a migration that changes the contract', '20260101T0000_initial'],
    ['a hash', HASH_HEAD],
    ['the contract the migration starts from', `${FILL}^`],
  ])('says nothing when the contract is %s', async (_name, contract) => {
    const project = await projectWithDataMigration();

    expect(await run(project, ['migration', 'ref', 'set', 'production', contract])).toEqual([]);
  });
});

describe.each([
  ['migration status', ['migration', 'status']],
  ['db migrate --dry-run', ['db', 'migrate', '--dry-run']],
])('%s at the contract of a migration that changes only data', (_name, argv) => {
  it('names the migration when no ref requires it', async () => {
    const project = await projectWithDataMigration();
    await ref(project, 'production', []);

    const [warning, ...others] = await run(project, [...argv, '--to', 'production']);

    expect(others).toEqual([]);
    expect(warning).toMatchObject({
      code: 'MIGRATION.DATA_CHANGE_NOT_REQUIRED',
      severity: 'warn',
      summary: `\`db migrate --to production\` does not run migration ${FILL}`,
    });
    expect(commandsOf(warning)).toEqual([
      'prisma-test migration ref invariant add production values-filled',
      'prisma-test db migrate --to production',
    ]);
  });

  it('leaves the ref for the user to name without --to', async () => {
    const project = await projectWithDataMigration();

    const [warning] = await run(project, argv);

    expect(warning?.why).toBe(`${RULE} No ref requires "values-filled".`);
    expect(commandsOf(warning)).toEqual([
      'prisma-test migration ref invariant add <ref> values-filled',
      'prisma-test db migrate --to <ref>',
    ]);
  });

  it('says nothing when the ref requires it, so it runs', async () => {
    const project = await projectWithDataMigration();
    await ref(project, 'production', ['values-filled']);

    expect(await run(project, [...argv, '--to', 'production'])).toEqual([]);
  });

  it('says nothing about one another ref requires', async () => {
    const project = await projectWithDataMigration();
    await ref(project, 'production', ['values-filled']);

    expect(await run(project, argv)).toEqual([]);
  });

  it('says nothing about one the database records', async () => {
    const project = await projectWithDataMigration();

    expect(await run(project, argv, ['values-filled'])).toEqual([]);
  });

  it('says nothing when another migration on the route provides the same invariant', async () => {
    const project = await createOfflineProject({ storageHash: HASH_HEAD });
    await seedContractSnapshot({ migrationsDir: project.migrationsDir, storageHash: HASH_HEAD });
    for (const [dirName, from] of [
      ['20260101T0000_initial', null],
      [FILL, HASH_HEAD],
    ] as const) {
      await seedMigrationPackage({
        appMigrationsDir: project.appMigrationsDir,
        dirName,
        from,
        to: HASH_HEAD,
        ops: [dataOp('values-filled')],
      });
    }

    expect(await run(project, argv, 'empty database')).toEqual([]);
  });
});
