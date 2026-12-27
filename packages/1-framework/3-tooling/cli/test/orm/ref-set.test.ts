import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { writeRef } from '@internal/migration-tools/refs';
import { afterEach, describe, expect, it } from 'vitest';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import {
  cleanupRefProjects,
  emptyProject,
  HASH_A,
  HASH_ABSENT,
  HASH_B,
  harness,
  ormConfig,
  refPointerPath,
  refsDirIn,
  seedForkedRefProject,
  seedProjectMissingSnapshot,
  seedRefProject,
} from './ref-fixtures';

afterEach(cleanupRefProjects);

describe('ref set', () => {
  it('settles as a completed envelope and writes only the pointer', async () => {
    const { dir } = await seedRefProject();

    const run = await harness().run(['migration', 'ref', 'set', 'staging', HASH_A, '--json'], {
      cwd: dir,
    });

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({ ok: true, exitCode: 0 });
    expect(resultMatchingOutputSchema('migration ref set', run.envelope)).toEqual({
      ref: { name: 'staging', hash: HASH_A, invariants: [] },
      addedInvariants: [],
    });
    expect(JSON.parse(await readFile(refPointerPath(dir, 'staging'), 'utf-8'))).toEqual({
      formatVersion: 1,
      hash: HASH_A,
      invariants: [],
    });
  });

  it('keeps the invariants and policies of an existing ref and reports them', async () => {
    const { dir } = await seedRefProject();
    const policies = {
      change: ['migrate'],
      dataProtection: { dataLoss: 'data-loss-forbidden' },
    } as const;
    await writeRef(refsDirIn(dir), 'production', {
      hash: HASH_B,
      invariants: ['split-user-name'],
      policies,
    });

    const run = await harness().run(['migration', 'ref', 'set', 'production', HASH_A, '--json'], {
      cwd: dir,
    });

    expect(run.exitCode).toBe(0);
    expect(resultMatchingOutputSchema('migration ref set', run.envelope)).toEqual({
      ref: { name: 'production', hash: HASH_A, invariants: ['split-user-name'], policies },
      addedInvariants: [],
    });
    expect(JSON.parse(await readFile(refPointerPath(dir, 'production'), 'utf-8'))).toEqual({
      formatVersion: 1,
      hash: HASH_A,
      invariants: ['split-user-name'],
      policies,
    });
  });

  it('renders one summary block naming the ref and the contract it points at', async () => {
    const { dir } = await seedRefProject();

    const run = await harness().run(['migration', 'ref', 'set', 'staging', HASH_A], {
      cwd: dir,
      isTty: { stdout: true },
    });

    expect(run.presented?.presentation.human).toEqual([
      {
        kind: 'summary',
        status: 'ok',
        text: [
          { text: 'Set ref "' },
          { text: 'staging', tone: 'ref' },
          { text: '" → ' },
          { text: HASH_A, tone: 'identifier' },
        ],
      },
    ]);
  });

  it('prints the contract hash the ref now points at', async () => {
    const { dir } = await seedRefProject();
    await writeRef(refsDirIn(dir), 'production', { hash: HASH_A, invariants: [] });

    const run = await harness().run(['migration', 'ref', 'set', 'staging', 'production'], {
      cwd: dir,
    });

    expect(run.stdout).toBe(`${HASH_A}\n`);
  });

  it('resolves another ref name to its hash', async () => {
    const { dir } = await seedRefProject();
    await writeRef(refsDirIn(dir), 'production', { hash: HASH_B, invariants: [] });

    const run = await harness().run(
      ['migration', 'ref', 'set', 'staging', 'production', '--json'],
      {
        cwd: dir,
      },
    );

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toEqual({
      ref: { name: 'staging', hash: HASH_B, invariants: [] },
      addedInvariants: [],
    });
  });

  describe('promoting one ref to another', () => {
    const policies = { change: ['migrate'] } as const;

    async function projectWithStagingAhead() {
      const { dir } = await seedRefProject();
      await writeRef(refsDirIn(dir), 'staging', {
        hash: HASH_B,
        invariants: ['split-user-name', 'backfill-user-phone'],
        policies: { change: ['reconcile'] },
      });
      await writeRef(refsDirIn(dir), 'production', {
        hash: HASH_A,
        invariants: ['hotfix-null-emails', 'backfill-user-phone'],
        policies,
      });
      return dir;
    }

    it("writes the other ref's contract and both refs' invariants, sorted, and keeps its own policies", async () => {
      const dir = await projectWithStagingAhead();

      const run = await harness().run(
        ['migration', 'ref', 'set', 'production', 'staging', '--json'],
        { cwd: dir },
      );

      expect(run.exitCode).toBe(0);
      expect(JSON.parse(await readFile(refPointerPath(dir, 'production'), 'utf-8'))).toEqual({
        formatVersion: 1,
        hash: HASH_B,
        invariants: ['backfill-user-phone', 'hotfix-null-emails', 'split-user-name'],
        policies,
      });
      expect(resultMatchingOutputSchema('migration ref set', run.envelope)).toEqual({
        ref: {
          name: 'production',
          hash: HASH_B,
          invariants: ['backfill-user-phone', 'hotfix-null-emails', 'split-user-name'],
          policies,
        },
        addedInvariants: ['split-user-name'],
      });
    });

    it('names the invariants it added', async () => {
      const dir = await projectWithStagingAhead();

      const run = await harness().run(['migration', 'ref', 'set', 'production', 'staging'], {
        cwd: dir,
        isTty: { stdout: true },
      });

      expect(run.presented?.presentation.human.at(-1)).toEqual({
        kind: 'summary',
        status: 'info',
        text: 'Added the invariants staging requires: split-user-name.',
      });
    });

    it('reports the invariants as it writes them when a ref file lists one twice', async () => {
      const { dir } = await seedRefProject();
      await writeRef(refsDirIn(dir), 'staging', { hash: HASH_B, invariants: ['split-user-name'] });
      await writeFile(
        refPointerPath(dir, 'production'),
        JSON.stringify({
          formatVersion: 1,
          hash: HASH_A,
          invariants: ['hotfix-null-emails', 'hotfix-null-emails'],
        }),
      );

      const run = await harness().run(
        ['migration', 'ref', 'set', 'production', 'staging', '--json'],
        { cwd: dir },
      );
      const file = JSON.parse(await readFile(refPointerPath(dir, 'production'), 'utf-8'));

      expect(file.invariants).toEqual(['hotfix-null-emails', 'split-user-name']);
      expect(run.presented?.data).toMatchObject({ ref: { invariants: file.invariants } });
    });

    it("gives a ref that does not exist yet the other ref's invariants", async () => {
      const dir = await projectWithStagingAhead();

      const run = await harness().run(['migration', 'ref', 'set', 'preview', 'staging', '--json'], {
        cwd: dir,
      });

      expect(run.exitCode).toBe(0);
      expect(JSON.parse(await readFile(refPointerPath(dir, 'preview'), 'utf-8'))).toEqual({
        formatVersion: 1,
        hash: HASH_B,
        invariants: ['backfill-user-phone', 'split-user-name'],
      });
    });

    it.each([
      ['a hash', () => HASH_B],
      ['a migration directory', (secondDirName: string) => secondDirName],
    ])('keeps the invariants as they are when the contract is %s', async (_name, contractOf) => {
      const { dir, secondDirName } = await seedRefProject();
      await writeRef(refsDirIn(dir), 'production', {
        hash: HASH_A,
        invariants: ['hotfix-null-emails'],
      });

      const run = await harness().run(
        ['migration', 'ref', 'set', 'production', contractOf(secondDirName), '--json'],
        { cwd: dir },
      );

      expect(run.exitCode).toBe(0);
      expect(run.presented?.data).toEqual({
        ref: { name: 'production', hash: HASH_B, invariants: ['hotfix-null-emails'] },
        addedInvariants: [],
      });
      expect(JSON.parse(await readFile(refPointerPath(dir, 'production'), 'utf-8'))).toEqual({
        formatVersion: 1,
        hash: HASH_B,
        invariants: ['hotfix-null-emails'],
      });
    });
  });

  it('resolves a migration directory name to its destination contract', async () => {
    const { dir, initialDirName } = await seedRefProject();

    const run = await harness().run(
      ['migration', 'ref', 'set', 'staging', initialDirName, '--json'],
      {
        cwd: dir,
      },
    );

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({ ref: { hash: HASH_A } });
  });

  it('resolves <dir>^ to the source contract of that migration', async () => {
    const { dir, secondDirName } = await seedRefProject();

    const run = await harness().run(
      ['migration', 'ref', 'set', 'staging', `${secondDirName}^`, '--json'],
      {
        cwd: dir,
      },
    );

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({ ref: { hash: HASH_A } });
  });

  it('resolves a path to a migration directory, as migration plan prints it', async () => {
    const { dir, initialDirName } = await seedRefProject();

    const run = await harness().run(
      ['migration', 'ref', 'set', 'staging', `migrations/app/${initialDirName}`, '--json'],
      { cwd: dir },
    );

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({ ref: { hash: HASH_A } });
  });

  it('resolves <path>^ to the source contract of that migration', async () => {
    const { dir, secondDirName } = await seedRefProject();

    const run = await harness().run(
      ['migration', 'ref', 'set', 'staging', `migrations/app/${secondDirName}^`, '--json'],
      { cwd: dir },
    );

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({ ref: { hash: HASH_A } });
  });

  it('refuses a path that is not a migration directory of the app space', async () => {
    const { dir, initialDirName } = await seedRefProject();

    const run = await harness().run(
      ['migration', 'ref', 'set', 'staging', `elsewhere/${initialDirName}`, '--json'],
      { cwd: dir },
    );

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({ ok: false, error: { code: 'MIGRATION.REF_NOT_FOUND' } });
    expect(existsSync(refPointerPath(dir, 'staging'))).toBe(false);
  });

  it.each(['@contract', '@db'])(
    'refuses the reserved reference %s, naming what the argument takes',
    async (input) => {
      const { dir } = await seedRefProject();

      const run = await harness().run(['migration', 'ref', 'set', 'staging', input, '--json'], {
        cwd: dir,
      });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'MIGRATION.REF_WRONG_GRAMMAR',
          why: `"${input}" is a reserved reference; the contract argument takes a contract recorded in the migrations directory (hash, prefix, ref name, migration directory name or path, or <dir>^)`,
        },
      });
      expect(existsSync(refPointerPath(dir, 'staging'))).toBe(false);
    },
  );

  it('overwrites an existing pointer', async () => {
    const { dir } = await seedRefProject();
    const cli = harness();

    await cli.run(['migration', 'ref', 'set', 'staging', HASH_A, '--json'], { cwd: dir });
    const run = await cli.run(['migration', 'ref', 'set', 'staging', HASH_B, '--json'], {
      cwd: dir,
    });

    expect(run.exitCode).toBe(0);
    expect(JSON.parse(await readFile(refPointerPath(dir, 'staging'), 'utf-8'))).toEqual({
      formatVersion: 1,
      hash: HASH_B,
      invariants: [],
    });
  });

  it('refuses a hash the migration graph does not carry, writing no pointer', async () => {
    const { dir } = await seedRefProject();

    const run = await harness().run(['migration', 'ref', 'set', 'staging', HASH_ABSENT, '--json'], {
      cwd: dir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION.HASH_NOT_IN_GRAPH' },
    });
    expect(existsSync(refPointerPath(dir, 'staging'))).toBe(false);
  });

  it('refuses a hash outside a forked graph with the same code, not a fork error', async () => {
    const dir = await seedForkedRefProject();

    const run = await harness().run(['migration', 'ref', 'set', 'staging', HASH_ABSENT, '--json'], {
      cwd: dir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'MIGRATION.HASH_NOT_IN_GRAPH',
        meta: { reachableHashes: [HASH_A, HASH_B, EMPTY_CONTRACT_HASH].sort() },
      },
    });
    expect(existsSync(refPointerPath(dir, 'staging'))).toBe(false);
  });

  it('sets a ref to either tip of a forked graph', async () => {
    const dir = await seedForkedRefProject();

    const run = await harness().run(['migration', 'ref', 'set', 'staging', HASH_B, '--json'], {
      cwd: dir,
    });

    expect(run.exitCode).toBe(0);
    expect(JSON.parse(await readFile(refPointerPath(dir, 'staging'), 'utf-8'))).toEqual({
      formatVersion: 1,
      hash: HASH_B,
      invariants: [],
    });
  });

  it('names the empty graph and offers planning when the project has no migrations', async () => {
    const dir = await emptyProject();

    const run = await harness().run(['migration', 'ref', 'set', 'staging', HASH_A, '--json'], {
      cwd: dir,
    });
    const envelope = run.envelope;

    expect(run.exitCode).toBe(2);
    expect(envelope).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION.HASH_NOT_IN_GRAPH', why: expect.stringContaining('empty') },
      nextActions: [{ kind: 'run-command', command: 'prisma-test migration plan' }],
    });
  });

  it.each([
    { form: '@empty', input: () => '@empty' },
    { form: 'its hash', input: () => EMPTY_CONTRACT_HASH },
    { form: '<first migration>^', input: (first: string) => `${first}^` },
  ])('refuses the empty contract written as $form with one code', async ({ input }) => {
    const { dir, initialDirName } = await seedRefProject();
    const typed = input(initialDirName);

    const run = await harness().run(['migration', 'ref', 'set', 'staging', typed, '--json'], {
      cwd: dir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'MIGRATION.REF_SET_EMPTY_SENTINEL',
        summary: `A ref cannot point at the empty contract: "${typed}"`,
        why: `"${typed}" names the empty contract, the state of a database before any migration. \`migration ref set\` points a ref only at a contract a migration leads to.`,
        meta: { input: typed, storageHash: EMPTY_CONTRACT_HASH },
      },
    });
    expect(existsSync(refPointerPath(dir, 'staging'))).toBe(false);
  });

  it('refuses a contract whose bundle never got its snapshot written', async () => {
    const dir = await seedProjectMissingSnapshot();

    const run = await harness().run(['migration', 'ref', 'set', 'staging', HASH_A, '--json'], {
      cwd: dir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'CLI.FILE_NOT_FOUND' },
      nextActions: [
        {
          kind: 'run-command',
          label: `For an app-space migration planned to the emitted contract, re-emit the contract snapshot: emit that contract again, then run this command, the \`migration plan\` that wrote the migration ending at ${HASH_A}, with its \`--from\` and no \`--to\`, then delete the new migration directory it writes, which repeats the existing migration; the snapshot stays. A plan with \`--to\` reads the snapshot, so it cannot re-emit it`,
          command: 'prisma-test migration plan --from <contract>',
        },
        {
          kind: 'run-command',
          label:
            "For an extension's snapshot in an application, run this command without `--output-path`, which writes the head snapshot of each installed extension again",
          command: 'prisma-test contract emit',
        },
        {
          kind: 'user-choice',
          label:
            "For an extension's snapshot in an extension package, re-run its contract-space build",
        },
        {
          kind: 'user-choice',
          label:
            'Or restore migrations/snapshots/ from version control; a snapshot of an earlier version of an extension can only be restored from version control',
        },
      ],
    });
    expect(existsSync(refPointerPath(dir, 'staging'))).toBe(false);
  });

  it('refuses an invalid ref name', async () => {
    const { dir } = await seedRefProject();

    const run = await harness().run(['migration', 'ref', 'set', '../evil', HASH_A, '--json'], {
      cwd: dir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION.INVALID_REF_NAME' },
    });
  });

  it('gives the errored envelope typed next actions and no fix prose', async () => {
    const { dir } = await seedRefProject();

    const run = await harness().run(['migration', 'ref', 'set', 'staging', HASH_ABSENT, '--json'], {
      cwd: dir,
    });
    const envelope = run.envelope;

    expect(envelope?.ok).toBe(false);
    expect(envelope?.nextActions.length).toBeGreaterThan(0);
    expect(envelope?.ok).toBe(false);
    expect(envelope).not.toHaveProperty('error.fix');
  });

  it('resolves the refs directory against the run cwd, not the process cwd', async () => {
    const { dir } = await seedRefProject('db');

    const run = await harness({ ...ormConfig(), migrations: { dir: 'db' } }).run(
      ['migration', 'ref', 'set', 'staging', HASH_A, '--json'],
      { cwd: dir },
    );

    expect(run.exitCode).toBe(0);
    expect(existsSync(refPointerPath(dir, 'staging', 'db'))).toBe(true);
  });

  it('fails before the handler when the orm section is structurally invalid', async () => {
    const { dir } = await seedRefProject();

    const run = await harness({ migrations: { dir: 42 } }).run(
      ['migration', 'ref', 'set', 'staging', HASH_A, '--json'],
      { cwd: dir },
    );

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'CLI.CONFIG_SECTION_INVALID' },
    });
  });
});
