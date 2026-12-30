import { afterEach, describe, expect, it } from 'vitest';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import { cleanupRefProjects, emptyProject, HASH_A, harness } from './ref-fixtures';
import { readText, refFileText, writeRefText } from './ref-policy-fixtures';

afterEach(cleanupRefProjects);

const POLICIES = { change: ['migrate'] } as const;

async function projectWithProductionRef(
  content: unknown = {
    formatVersion: 1,
    hash: HASH_A,
    invariants: ['verify-emails', 'backfill-user-phone', 'split-user-name'],
    policies: POLICIES,
  },
) {
  const dir = await emptyProject();
  const path = await writeRefText(dir, 'production', content);
  return { dir, path };
}

function runInvariant(dir: string, args: readonly string[]) {
  return harness().run(['migration', 'ref', 'invariant', ...args], { cwd: dir });
}

describe('ref invariant delete', () => {
  it('deletes ids, writes the rest sorted, and keeps the hash and policies', async () => {
    const { dir, path } = await projectWithProductionRef();

    const run = await runInvariant(dir, ['delete', 'production', 'split-user-name']);

    expect(run.exitCode).toBe(0);
    expect(await readText(path)).toBe(
      refFileText({
        formatVersion: 1,
        hash: HASH_A,
        invariants: ['backfill-user-phone', 'verify-emails'],
        policies: POLICIES,
      }),
    );
  });

  it('deletes an id no migration provides, such as a misspelt one', async () => {
    const { dir, path } = await projectWithProductionRef({
      formatVersion: 1,
      hash: HASH_A,
      invariants: ['backfill-user-fone'],
    });

    const run = await runInvariant(dir, ['delete', 'production', 'backfill-user-fone']);

    expect(run.exitCode).toBe(0);
    expect(JSON.parse(await readText(path))).toMatchObject({ invariants: [] });
  });

  it('reports the ref, its ids and the ids deleted', async () => {
    const { dir } = await projectWithProductionRef();

    const run = await runInvariant(dir, [
      'delete',
      'production',
      'split-user-name',
      'not-required',
      '--json',
    ]);

    expect(resultMatchingOutputSchema('migration ref invariant delete', run.envelope)).toEqual({
      ref: { name: 'production' },
      invariants: ['backfill-user-phone', 'verify-emails'],
      deleted: ['split-user-name'],
    });
  });

  it('says what it deleted, what was not required, and that no database changed', async () => {
    const { dir } = await projectWithProductionRef();

    const run = await runInvariant(dir, [
      'delete',
      'production',
      'split-user-name',
      'not-required',
    ]);

    expect(run.presented?.presentation.human).toEqual([
      {
        kind: 'summary',
        status: 'ok',
        text: [
          { text: 'Ref ' },
          { text: 'production', tone: 'ref' },
          { text: ' no longer requires these invariants (' },
          { text: 'migrations/app/refs/production.json', tone: 'identifier' },
          { text: ')' },
        ],
      },
      { kind: 'list', items: ['split-user-name'] },
      { kind: 'summary', status: 'info', text: 'Not required, so not deleted: not-required.' },
      {
        kind: 'summary',
        status: 'info',
        text: 'No database was changed. A deploy to production no longer requires a route that runs these data changes.',
      },
    ]);
  });

  it('writes nothing and says so when the ref requires none of the ids', async () => {
    const handWritten = JSON.stringify(
      { formatVersion: 1, hash: HASH_A, invariants: ['verify-emails', 'split-user-name'] },
      null,
      4,
    );
    const { dir, path } = await projectWithProductionRef(handWritten);

    const run = await runInvariant(dir, ['delete', 'production', 'not-required']);

    expect(run.exitCode).toBe(0);
    expect(await readText(path)).toBe(handWritten);
    expect(run.presented?.presentation.human).toEqual([
      {
        kind: 'summary',
        status: 'info',
        text: [
          { text: 'Nothing changed: ref ' },
          { text: 'production', tone: 'ref' },
          { text: ' requires none of these invariants. No file was written.' },
        ],
      },
    ]);
  });

  it('says in its help that a refused deploy is no reason to delete an id', async () => {
    const { dir } = await projectWithProductionRef();

    const run = await runInvariant(dir, ['delete', '--help']);
    const help = run.stdout.replace(/│/g, '').replace(/\s+/g, ' ');

    expect(help).toContain(
      'A refused deploy is not a reason to delete an id. The ref requires it so that every database reaching the ref has had that data change.',
    );
  });

  describe('fails, leaving the files as they were', () => {
    it.each([
      ['no id', ['production'], 'CLI.INVALID_ARGUMENTS'],
      ['the head ref', ['head', 'verify-emails'], 'CLI.INVALID_ARGUMENTS'],
      ['a ref that does not exist', ['staging', 'verify-emails'], 'MIGRATION.UNKNOWN_REF'],
      ['a ref file that is not valid', ['broken', 'verify-emails'], 'MIGRATION.INVALID_REF_FILE'],
    ] as const)('for %s', async (_name, args, code) => {
      const { dir, path } = await projectWithProductionRef();
      const brokenPath = await writeRefText(dir, 'broken', { formatVersion: 1, hash: HASH_A });
      const headPath = await writeRefText(dir, 'head', {
        formatVersion: 1,
        hash: HASH_A,
        invariants: ['verify-emails'],
      });
      const before = await Promise.all([path, brokenPath, headPath].map(readText));

      const run = await runInvariant(dir, ['delete', ...args, '--json']);

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({ ok: false, error: { code } });
      expect(await Promise.all([path, brokenPath, headPath].map(readText))).toEqual(before);
    });
  });
});
