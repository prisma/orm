import { afterEach, describe, expect, it } from 'vitest';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import {
  cleanupRefProjects,
  HASH_A,
  harness,
  refPointerPath,
  seedRefProject,
} from './ref-fixtures';
import { readText, refFileText, writeRefText } from './ref-policy-fixtures';

afterEach(cleanupRefProjects);

const PROVIDED = ['backfill-user-phone', 'split-user-name', 'verify-emails'] as const;

const POLICIES = { change: ['migrate'] } as const;

async function projectWithProductionRef(invariants: readonly string[]) {
  const { dir } = await seedRefProject('migrations', PROVIDED);
  const path = await writeRefText(dir, 'production', {
    formatVersion: 1,
    hash: HASH_A,
    invariants,
    policies: POLICIES,
  });
  return { dir, path };
}

function runInvariant(dir: string, args: readonly string[]) {
  return harness().run(['migration', 'ref', 'invariant', ...args], { cwd: dir });
}

describe('ref invariant add', () => {
  it('adds ids, sorted, and keeps the hash and policies', async () => {
    const { dir, path } = await projectWithProductionRef(['verify-emails']);

    const run = await runInvariant(dir, [
      'add',
      'production',
      'split-user-name',
      'backfill-user-phone',
    ]);

    expect(run.exitCode).toBe(0);
    expect(await readText(path)).toBe(
      refFileText({
        formatVersion: 1,
        hash: HASH_A,
        invariants: ['backfill-user-phone', 'split-user-name', 'verify-emails'],
        policies: POLICIES,
      }),
    );
  });

  it('reports the ref, its ids and the ids added', async () => {
    const { dir } = await projectWithProductionRef(['verify-emails']);

    const run = await runInvariant(dir, [
      'add',
      'production',
      'split-user-name',
      'verify-emails',
      '--json',
    ]);

    expect(resultMatchingOutputSchema('migration ref invariant add', run.envelope)).toEqual({
      ref: { name: 'production' },
      invariants: ['split-user-name', 'verify-emails'],
      added: ['split-user-name'],
    });
  });

  it('says what it added, what was already required, and that no database changed', async () => {
    const { dir } = await projectWithProductionRef(['verify-emails']);

    const run = await runInvariant(dir, ['add', 'production', 'split-user-name', 'verify-emails']);

    expect(run.presented?.presentation.human).toEqual([
      {
        kind: 'summary',
        status: 'ok',
        text: [
          { text: 'Ref ' },
          { text: 'production', tone: 'ref' },
          { text: ' now requires these invariants (' },
          { text: 'migrations/app/refs/production.json', tone: 'identifier' },
          { text: ')' },
        ],
      },
      { kind: 'list', items: ['split-user-name'] },
      { kind: 'summary', status: 'info', text: 'Already required: verify-emails.' },
      {
        kind: 'summary',
        status: 'info',
        text: 'No database was changed. A deploy to production takes a route that runs each data change the database has not had.',
      },
    ]);
  });

  it('writes nothing and says so when every id is already required', async () => {
    const { dir } = await seedRefProject('migrations', PROVIDED);
    const handWritten = JSON.stringify(
      { formatVersion: 1, hash: HASH_A, invariants: ['verify-emails', 'split-user-name'] },
      null,
      4,
    );
    const path = await writeRefText(dir, 'production', handWritten);

    const run = await runInvariant(dir, ['add', 'production', 'verify-emails']);

    expect(run.exitCode).toBe(0);
    expect(await readText(path)).toBe(handWritten);
    expect(run.presented?.presentation.human).toEqual([
      {
        kind: 'summary',
        status: 'info',
        text: [
          { text: 'Nothing changed: ref ' },
          { text: 'production', tone: 'ref' },
          { text: ' already requires these invariants. No file was written.' },
        ],
      },
    ]);
  });

  it('refuses an id no migration provides, leaving the file as it was', async () => {
    const { dir, path } = await projectWithProductionRef([]);
    const before = await readText(path);

    const run = await runInvariant(dir, [
      'add',
      'production',
      'split-user-name',
      'backfill-user-fone',
      '--json',
    ]);

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'MIGRATION.UNKNOWN_INVARIANT',
        summary: 'No migration provides this invariant',
        why: 'No migration provides "backfill-user-fone", so the ref cannot require it. Migrations provide "backfill-user-phone", "split-user-name", "verify-emails".',
        meta: { unknown: ['backfill-user-fone'], ref: { name: 'production' } },
      },
      nextActions: [
        {
          kind: 'run-command',
          label:
            'If you just wrote the dataTransform in a migration no database has applied, run its migration.ts with node, then run this command again',
          command:
            'prisma-test migration ref invariant add production backfill-user-fone split-user-name',
        },
        {
          kind: 'run-command',
          label:
            "Or, if a database has applied that migration, provide the id in a new migration from the ref's contract to itself: while the emitted contract is the ref's contract, run this command, add a dataTransform with the id to the migration.ts it writes, and run that file with node",
          command: 'prisma-test migration new --from production --name <name>',
        },
        {
          kind: 'run-command',
          label: 'Then, if a database has applied that migration, run this command again',
          command:
            'prisma-test migration ref invariant add production backfill-user-fone split-user-name',
        },
        { kind: 'user-choice', label: 'If an id is misspelt, name the id a migration provides.' },
      ],
    });
    expect(await readText(path)).toBe(before);
  });

  it('quotes each id for a shell in the command it says to run again', async () => {
    const { dir } = await projectWithProductionRef([]);

    const run = await runInvariant(dir, ['add', 'production', "user's-phone", '--json']);

    const QUOTED = "prisma-test migration ref invariant add production 'user'\\''s-phone'";
    expect(run.envelope).toMatchObject({
      error: { code: 'MIGRATION.UNKNOWN_INVARIANT' },
      nextActions: [{ command: QUOTED }, {}, { command: QUOTED }, {}],
    });
  });

  describe('fails, leaving the files as they were', () => {
    it.each([
      ['no id', ['production'], 'CLI.INVALID_ARGUMENTS'],
      ['the head ref', ['head', 'verify-emails'], 'CLI.INVALID_ARGUMENTS'],
      ['a ref that does not exist', ['staging', 'verify-emails'], 'MIGRATION.UNKNOWN_REF'],
      ['a ref file that is not valid', ['broken', 'verify-emails'], 'MIGRATION.INVALID_REF_FILE'],
    ] as const)('for %s', async (_name, args, code) => {
      const { dir, path } = await projectWithProductionRef([]);
      const brokenPath = await writeRefText(dir, 'broken', { formatVersion: 1, hash: HASH_A });
      const headPath = await writeRefText(dir, 'head', {
        formatVersion: 1,
        hash: HASH_A,
        invariants: [],
      });
      const before = await Promise.all([path, brokenPath, headPath].map(readText));

      const run = await runInvariant(dir, ['add', ...args, '--json']);

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({ ok: false, error: { code } });
      expect(await Promise.all([path, brokenPath, headPath].map(readText))).toEqual(before);
    });
  });

  it('refuses a ref that does not exist without creating it', async () => {
    const { dir } = await seedRefProject('migrations', PROVIDED);

    await runInvariant(dir, ['add', 'staging', 'verify-emails']);

    await expect(readText(refPointerPath(dir, 'staging'))).rejects.toThrow();
  });
});
