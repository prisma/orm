import { writeRef } from '@internal/migration-tools/refs';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chooseAction, runCommandAction } from '../../src/utils/next-actions';
import { harness } from './fixtures/migration-plan-project';
import {
  createOfflineProject,
  type OfflineProject,
  removeOfflineProjects,
  resetRenderContractDtsMock,
  seedDbRef,
  seedMigrationPackage,
} from './fixtures/offline-project';

const HASH_TO = `c0ffee${'0'.repeat(58)}`;
const HASH_FROM = `beef${'1'.repeat(60)}`;
const HASH_NEXT = `dead${'2'.repeat(60)}`;
const HASH_ABSENT = 'f'.repeat(64);
const INITIAL = '20260101T0000_initial';
const NEXT = '20260102T0000_next';

beforeEach(resetRenderContractDtsMock);
afterEach(removeOfflineProjects);

/** empty → HASH_FROM → HASH_NEXT, with the emitted contract at HASH_TO. */
async function project(): Promise<OfflineProject> {
  const created = await createOfflineProject({ storageHash: HASH_TO });
  await seedMigrationPackage({
    appMigrationsDir: created.appMigrationsDir,
    dirName: INITIAL,
    from: null,
    to: HASH_FROM,
  });
  await seedMigrationPackage({
    appMigrationsDir: created.appMigrationsDir,
    dirName: NEXT,
    from: HASH_FROM,
    to: HASH_NEXT,
  });
  return created;
}

async function scaffold(target: OfflineProject, from: string) {
  const run = await harness(target).run(['migration', 'new', '--from', from, '--json'], {
    cwd: target.dir,
  });
  const envelope = run.envelope;
  return {
    exitCode: run.exitCode,
    data: run.presented?.data,
    envelope: envelope,
  };
}

describe('migration new --from takes every recorded contract reference form', () => {
  it.each([
    { form: 'a migration directory name', from: NEXT, startsAt: HASH_NEXT },
    {
      form: 'a path to a migration directory',
      from: `migrations/app/${NEXT}`,
      startsAt: HASH_NEXT,
    },
    { form: '<dir>^', from: `${NEXT}^`, startsAt: HASH_FROM },
    { form: '<path>^', from: `./migrations/app/${NEXT}^`, startsAt: HASH_FROM },
    { form: 'a hash prefix', from: 'dead22', startsAt: HASH_NEXT },
    { form: 'a full hash', from: HASH_FROM, startsAt: HASH_FROM },
  ])('starts from $form', async ({ from, startsAt }) => {
    expect(await scaffold(await project(), from)).toMatchObject({
      exitCode: 0,
      data: { from: startsAt, to: HASH_TO },
    });
  });

  it('starts from a ref name', async () => {
    const target = await project();
    await writeRef(join(target.appMigrationsDir, 'refs'), 'staging', {
      hash: HASH_NEXT,
      invariants: [],
    });

    expect(await scaffold(target, 'staging')).toMatchObject({
      exitCode: 0,
      data: { from: HASH_NEXT },
    });
  });

  it.each([`${INITIAL}^`, '@empty', 'empty'])(
    'starts from the empty contract for %s',
    async (from) => {
      expect(await scaffold(await project(), from)).toMatchObject({
        exitCode: 0,
        data: { path: expect.any(String), to: HASH_TO },
      });
    },
  );

  it('refuses an input that is both a ref name and a migration directory name', async () => {
    const target = await project();
    await seedMigrationPackage({
      appMigrationsDir: target.appMigrationsDir,
      dirName: 'staging',
      from: HASH_NEXT,
      to: HASH_TO,
    });
    await writeRef(join(target.appMigrationsDir, 'refs'), 'staging', {
      hash: HASH_FROM,
      invariants: [],
    });

    expect(await scaffold(target, 'staging')).toMatchObject({
      exitCode: 2,
      envelope: { ok: false, error: { code: 'MIGRATION.REF_AMBIGUOUS' } },
    });
  });

  it.each(['@db', '@contract'])('refuses the reserved reference %s', async (from) => {
    expect(await scaffold(await project(), from)).toMatchObject({
      exitCode: 2,
      envelope: {
        ok: false,
        error: {
          code: 'MIGRATION.REF_WRONG_GRAMMAR',
          why: `"${from}" is a reserved reference; --from takes a contract recorded in the migrations directory (hash, prefix, ref name, migration directory name or path, <dir>^, or @empty)`,
        },
      },
    });
  });

  it('refuses a ref whose contract no migration records, keeping the --from it was given', async () => {
    const target = await project();
    await writeRef(join(target.appMigrationsDir, 'refs'), 'staging', {
      hash: HASH_ABSENT,
      invariants: [],
    });

    expect(await scaffold(target, 'staging')).toMatchObject({
      exitCode: 2,
      envelope: {
        ok: false,
        error: {
          code: 'MIGRATION.HASH_NOT_IN_GRAPH',
          summary: `The \`staging\` ref points at contract \`${HASH_ABSENT}\`, which is not present in your migration graph`,
          meta: { input: 'staging', ref: { name: 'staging' }, storageHash: HASH_ABSENT },
        },
        nextActions: [
          {
            kind: 'run-command',
            command: `prisma-test migration plan --from ${NEXT} --to staging --name=staging`,
          },
          { kind: 'run-command', command: 'prisma-test migration new --from staging' },
        ],
      },
    });
  });

  it('refuses a full hash no migration records as a contract outside the graph', async () => {
    expect(await scaffold(await project(), HASH_ABSENT)).toMatchObject({
      exitCode: 2,
      envelope: {
        ok: false,
        error: {
          code: 'MIGRATION.HASH_NOT_IN_GRAPH',
          meta: { input: HASH_ABSENT, storageHash: HASH_ABSENT },
        },
      },
    });
  });

  it('says where a path must point when it names no migration directory', async () => {
    const target = await project();

    expect(await scaffold(target, `elsewhere/${NEXT}`)).toMatchObject({
      exitCode: 2,
      envelope: {
        ok: false,
        error: {
          code: 'MIGRATION.REF_NOT_FOUND',
          why: `"elsewhere/${NEXT}" resolves to ${join(target.dir, 'elsewhere', NEXT)}, which is not directly inside ${target.appMigrationsDir}, the directory a path must name a migration directory in.`,
        },
      },
    });
  });
});

describe('migration new --from on an empty migrations directory', () => {
  it.each([
    { from: '@empty', dbRef: false },
    { from: 'empty', dbRef: false },
    { from: '@empty', dbRef: true },
  ])('starts $from from the empty contract (db ref: $dbRef)', async ({ from, dbRef }) => {
    const empty = await createOfflineProject({ storageHash: HASH_TO });
    if (dbRef) {
      await seedDbRef({ appMigrationsDir: empty.appMigrationsDir, storageHash: HASH_FROM });
    }

    expect(await scaffold(empty, from)).toMatchObject({
      exitCode: 0,
      data: { path: expect.any(String), to: HASH_TO },
    });
  });

  it.each(['@db', '@contract'])('refuses the reserved reference %s as one', async (from) => {
    const empty = await createOfflineProject({ storageHash: HASH_TO });

    expect(await scaffold(empty, from)).toMatchObject({
      exitCode: 2,
      envelope: { ok: false, error: { code: 'MIGRATION.REF_WRONG_GRAMMAR' } },
    });
  });

  it.each([
    {
      dbRef: false,
      nextActions: [
        chooseAction(
          'Omit --from, or pass --from @empty: the first migration starts from an empty database.',
        ),
      ],
    },
    {
      dbRef: true,
      nextActions: [
        runCommandAction(
          'Run this command first, which writes the baseline migration for the db ref',
          'prisma-test migration plan',
        ),
        chooseAction(
          "Or pass --from @empty, but only for a database that is empty: one at the db ref's contract cannot apply a migration from an empty database.",
        ),
      ],
    },
  ])(
    'refuses any other contract, and says what to do (db ref: $dbRef)',
    async ({ dbRef, nextActions }) => {
      const empty = await createOfflineProject({ storageHash: HASH_TO });
      if (dbRef) {
        await seedDbRef({ appMigrationsDir: empty.appMigrationsDir, storageHash: HASH_FROM });
      }

      expect(await scaffold(empty, HASH_FROM)).toMatchObject({
        exitCode: 2,
        envelope: {
          ok: false,
          error: {
            code: 'MIGRATION.HASH_NOT_IN_GRAPH',
            why: `--from "${HASH_FROM}" must name a contract a migration in migrations/app records, or @empty, and migrations/app has no migrations yet.`,
          },
          nextActions,
        },
      });
    },
  );
});
