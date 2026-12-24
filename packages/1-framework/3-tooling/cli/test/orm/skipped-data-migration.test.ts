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
  CONNECTION,
  driverConfig,
  fakeDatabase,
  HASH_BASE,
  HASH_HEAD,
  HASH_UNKNOWN,
  harness,
  projectWithOneMigration,
} from './fixtures/status-database';

afterEach(removeOfflineProjects);

const FILL = '20260102T0000_fill_values';
const HASH_MIDDLE = `cafe${'4'.repeat(60)}`;
const CODE = 'MIGRATION.DATA_CHANGE_NOT_RUN';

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
  storageHash = HASH_HEAD,
) {
  const db = fakeDatabase({
    signatures:
      recorded === 'empty database'
        ? new Map()
        : new Map([['app', { storageHash, invariants: recorded }]]),
  });
  const result = await harness(driverConfig(project, db)).run([...argv, '--json'], {
    cwd: project.dir,
  });
  expect(result.exitCode, result.stdout).toBe(0);
  return (result.envelope?.diagnostics ?? []).filter(({ code }) => code === CODE);
}

function commandsOf(diagnostic: Diagnostic | undefined) {
  return diagnostic?.nextActions.flatMap(({ command }) => (command === undefined ? [] : [command]));
}

describe('migration ref set with a migration that changes only data', () => {
  it('warns that a deploy to the ref does not run it, with the command that makes it run', async () => {
    const project = await projectWithDataMigration();

    expect(await run(project, ['migration', 'ref', 'set', 'production', FILL])).toEqual([
      {
        code: CODE,
        severity: 'warn',
        summary: `\`db migrate --to production\` does not run migration ${FILL}`,
        why: `${RULE} Ref \`production\` does not require "values-filled".`,
        nextActions: [
          {
            kind: 'run-command',
            label:
              'If the databases `production` deploys to need this data change and it is still right, make the ref require it',
            command: 'prisma-test migration ref invariant add production values-filled',
          },
          { kind: 'user-choice', label: 'If this is intended, there is nothing to do' },
        ],
        meta: { dirName: FILL, invariants: ['values-filled'], ref: { name: 'production' } },
      },
    ]);
  });

  it('names another ref that requires the migration, and does not say to delete it', async () => {
    const project = await projectWithDataMigration();
    await ref(project, 'staging', ['values-filled']);

    const [warning] = await run(project, ['migration', 'ref', 'set', 'production', FILL]);

    expect(warning).toMatchObject({
      severity: 'warn',
      why: `${RULE} Ref \`staging\` requires "values-filled"; ref \`production\` does not.`,
      meta: { requiredBy: ['staging'] },
    });
    expect(JSON.stringify(warning?.nextActions)).not.toContain('delete');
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
      code: CODE,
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
    expect(warning?.nextActions.at(-1)?.label).toBe(
      'If this is intended and no database has applied the migration, delete its directory',
    );
    expect(warning).toMatchObject({
      code: CODE,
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
      `prisma-test migration ref set <ref> ${FILL}`,
      'prisma-test migration ref invariant add <ref> values-filled',
      'prisma-test db migrate --to <ref>',
    ]);
  });

  it('says nothing when the ref requires it, so it runs', async () => {
    const project = await projectWithDataMigration();
    await ref(project, 'production', ['values-filled']);

    expect(await run(project, [...argv, '--to', 'production'])).toEqual([]);
  });

  it('names, as information, one that only another ref requires', async () => {
    const project = await projectWithDataMigration();
    await ref(project, 'production', []);
    await ref(project, 'staging', ['values-filled']);

    const [finding] = await run(project, [...argv, '--to', 'production']);

    expect(finding).toMatchObject({
      code: CODE,
      severity: 'info',
      why: `${RULE} Ref \`staging\` requires "values-filled"; ref \`production\` does not.`,
      meta: { requiredBy: ['staging'] },
    });
    expect(finding?.nextActions.at(-1)?.label).toBe(
      'If only the databases `staging` deploys to need this data change, there is nothing to do',
    );
  });

  it('names only the invariants the database lacks, and keeps a migration it has applied', async () => {
    const project = await projectWithDataMigration([dataOp('a'), dataOp('b')]);
    await ref(project, 'production', ['a']);

    const [warning] = await run(project, [...argv, '--to', 'production'], ['a']);

    expect(warning).toMatchObject({ severity: 'warn', meta: { invariants: ['b'] } });
    expect(commandsOf(warning)?.[0]).toBe('prisma-test migration ref invariant add production b');
    expect(warning?.nextActions.at(-1)?.label).toContain('Keep the migration');
  });

  it('prints commands that work in a project with no refs', async () => {
    const project = await projectWithDataMigration();
    const [warning] = await run(project, argv);

    for (const command of commandsOf(warning) ?? []) {
      if (command.includes('db migrate')) continue;
      await run(project, command.replace('<ref>', 'staging').split(' ').slice(1));
    }

    expect(await run(project, argv)).toEqual([]);
    expect(await run(project, [...argv, '--to', 'staging'])).toEqual([]);
  });

  it('repeats --db in the command that connects, and names every id', async () => {
    const project = await projectWithDataMigration([dataOp('a'), dataOp('b')]);
    await ref(project, 'production', []);

    const [warning] = await run(project, [...argv, '--to', 'production', '--db', CONNECTION]);

    expect(commandsOf(warning)).toEqual([
      'prisma-test migration ref invariant add production a b',
      'prisma-test db migrate --to production --db <url>',
    ]);
  });

  it('says nothing without --to about one a ref requires', async () => {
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

  describe('when the deploy leaves the contract of the migration', () => {
    /** base → middle → head, with a data-only migration at each of the first two. */
    async function projectMovingOn(atMiddle = '20260104T0000_at_middle') {
      const project = await createOfflineProject({ storageHash: HASH_HEAD });
      const steps = [
        ['20260101T0000_base', null, HASH_BASE],
        ['20260102T0000_at_base', HASH_BASE, HASH_BASE],
        ['20260103T0000_middle', HASH_BASE, HASH_MIDDLE],
        [atMiddle, HASH_MIDDLE, HASH_MIDDLE],
        ['20260105T0000_head', HASH_MIDDLE, HASH_HEAD],
      ] as const;
      for (const [dirName, from, to] of steps) {
        await seedContractSnapshot({ migrationsDir: project.migrationsDir, storageHash: to });
        await seedMigrationPackage({
          appMigrationsDir: project.appMigrationsDir,
          dirName,
          from,
          to,
          ...(from === to ? { ops: [dataOp(dirName.slice(14))] } : {}),
        });
      }
      await ref(project, 'production', []);
      return project;
    }

    it('names each migration it passes by, and says it is the last chance', async () => {
      const project = await projectMovingOn();

      const warnings = await run(project, [...argv, '--to', 'production'], [], HASH_BASE);

      expect(warnings.map(({ meta }) => meta?.['invariants'])).toEqual([
        ['at_base'],
        ['at_middle'],
      ]);
      for (const { why } of warnings) {
        expect(why).toContain('it is the last one that can run the migration');
      }
    });

    it('prints the deploy only after every command that makes the ref require one', async () => {
      const project = await projectMovingOn();

      const warnings = await run(project, [...argv, '--to', 'production'], [], HASH_BASE);

      expect(warnings.flatMap((warning) => commandsOf(warning) ?? [])).toEqual([
        'prisma-test migration ref invariant add production at_base',
        'prisma-test migration ref invariant add production at_middle',
        'prisma-test db migrate --to production',
      ]);
    });

    it('goes through the contracts in the order of the route when no ref is named, whatever the directories are called', async () => {
      const project = await projectMovingOn('20250101T0000_at_middle');

      const warnings = await run(project, argv, [], HASH_BASE);

      expect(warnings.map(({ meta }) => meta?.['invariants'])).toEqual([
        ['at_base'],
        ['at_middle'],
      ]);
    });

    it('warns even when another ref requires it, because this deploy is the last chance', async () => {
      const project = await projectMovingOn();
      await ref(project, 'staging', ['at_base', 'at_middle']);

      const findings = await run(project, [...argv, '--to', 'production'], [], HASH_BASE);

      expect(findings.map(({ severity }) => severity)).toEqual(['warn', 'warn']);
      expect(findings[0]?.meta?.['requiredBy']).toEqual(['staging']);
    });

    it('says nothing for a database with no signature, which holds no earlier rows', async () => {
      const project = await projectMovingOn();

      expect(await run(project, [...argv, '--to', 'production'], 'empty database')).toEqual([]);
    });

    it('says nothing about a contract the database has already left', async () => {
      const project = await projectMovingOn();

      expect(await run(project, [...argv, '--to', 'production'], [], HASH_HEAD)).toEqual([]);
    });
  });
});

describe('migration status that finds no route', () => {
  it.each([
    ['the signature is not in the graph', HASH_UNKNOWN, HASH_HEAD],
    ['no migration leads to the target', HASH_HEAD, HASH_BASE],
  ])('leaves a skipped migration out when %s', async (_name, databaseHash, target) => {
    const project = await createOfflineProject({ storageHash: HASH_HEAD });
    for (const [dirName, from, to] of [
      ['20260101T0000_base', null, HASH_BASE],
      ['20260102T0000_head', HASH_BASE, HASH_HEAD],
      ['20260103T0000_fill', target, target],
    ] as const) {
      await seedMigrationPackage({
        appMigrationsDir: project.appMigrationsDir,
        dirName,
        from,
        to,
        ...(from === to ? { ops: [dataOp('values-filled')] } : {}),
      });
    }

    expect(await run(project, ['migration', 'status', '--to', target], [], databaseHash)).toEqual(
      [],
    );
  });
});
