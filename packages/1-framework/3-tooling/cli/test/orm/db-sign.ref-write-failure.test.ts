import { chmod, mkdir } from 'node:fs/promises';
import { writeRef } from '@internal/migration-tools/refs';
import { ok } from '@internal/utils/result';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbSignSpaceOutcome } from '../../src/control-api/operations/db-sign';
import {
  cleanupProjectDirs,
  conflictSpace,
  envelopeOf,
  failedSpace,
  HASH_A,
  HASH_EXT,
  harness,
  mocks,
  NOT_PROVIDED,
  ormConfig,
  PROFILE_HASH,
  projectDir,
  refHashOf,
  refsDirOf,
  resetMocks,
  signedSpace,
} from './db-sign-fixtures';

beforeEach(resetMocks);
afterEach(cleanupProjectDirs);

/** Makes the app space's refs directory read-only for the duration of `run`. */
async function withReadOnlyAppRefs<T>(dir: string, run: () => Promise<T>): Promise<T> {
  await mkdir(refsDirOf(dir), { recursive: true });
  await chmod(refsDirOf(dir), 0o555);
  try {
    return await run();
  } finally {
    await chmod(refsDirOf(dir), 0o755);
  }
}

function settledError(run: { readonly json: readonly { readonly kind: string }[] }) {
  const terminal = run.json.at(-1);
  if (terminal === undefined || terminal.kind !== 'result') {
    throw new Error('the run did not settle');
  }
  const envelope = Reflect.get(terminal, 'envelope');
  return Reflect.get(Object(envelope), 'error');
}

describe('db sign when a ref cannot be written after the signatures are written', () => {
  beforeEach(() => {
    mocks.dbSign.mockResolvedValue(
      ok({
        changePolicy: ['migrate', 'reconcile'],
        spaces: [signedSpace('app', HASH_A), signedSpace('pgvector', HASH_EXT)],
      }),
    );
  });

  it('says the database was signed, names the ref it could not write, and writes the other refs', async () => {
    const dir = await projectDir();

    const run = await withReadOnlyAppRefs(dir, () =>
      harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir }),
    );

    expect(run.exitCode).toBe(2);
    expect(envelopeOf(run)).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION.SIGN_REFS_NOT_WRITTEN' },
    });
    expect(settledError(run)).toMatchObject({
      summary: 'Database signed, but 1 ref was not written',
      why: expect.stringMatching(
        /^The database was signed: the contract signatures of spaces "app", "pgvector" hold their contracts\. These refs were not written: ref "db" of space "app" \(.*EACCES.*\)\.$/,
      ),
      nextActions: [
        {
          kind: 'run-command',
          label: 'Sign again to write the refs that were not written',
          command: 'prisma-test db sign',
        },
      ],
      meta: {
        signedSpaces: ['app', 'pgvector'],
        failedSpaces: [],
        conflictSpaces: [],
        unwrittenRefs: [{ space: 'app', name: 'db', hash: HASH_A }],
        advancedRefs: [{ space: 'pgvector', name: 'db', hash: HASH_EXT }],
      },
    });
    expect(await refHashOf(dir, 'db', 'pgvector')).toBe(HASH_EXT);
    expect(await refHashOf(dir, 'db')).toBeUndefined();
  });

  it('says the database was signed when the snapshot of the app contract cannot be written, and writes the other refs', async () => {
    const dir = await projectDir();
    const snapshotsDir = join(dir, 'migrations', 'snapshots');
    await mkdir(snapshotsDir, { recursive: true });
    await chmod(snapshotsDir, 0o555);

    const run = await harness(ormConfig())
      .run(['db', 'sign', '--json'], { cwd: dir })
      .finally(() => chmod(snapshotsDir, 0o755));

    expect(run.exitCode).toBe(2);
    expect(settledError(run)).toMatchObject({
      code: 'MIGRATION.SIGN_REFS_NOT_WRITTEN',
      summary: 'Database signed, but 1 ref was not written',
      why: expect.stringMatching(
        /^The database was signed: the contract signatures of spaces "app", "pgvector" hold their contracts\. These refs were not written: ref "db" of space "app" \(.*\)\.$/,
      ),
      meta: {
        unwrittenRefs: [{ space: 'app', name: 'db', hash: HASH_A }],
        advancedRefs: [{ space: 'pgvector', name: 'db', hash: HASH_EXT }],
      },
    });
    expect(await refHashOf(dir, 'db', 'pgvector')).toBe(HASH_EXT);
    expect(await refHashOf(dir, 'db')).toBeUndefined();
  });

  it('repeats the contract, ref and config arguments in the command that finishes the job', async () => {
    const dir = await projectDir();
    await writeRef(refsDirOf(dir), 'staging', { hash: HASH_A, invariants: [] });

    const run = await withReadOnlyAppRefs(dir, () =>
      harness(ormConfig()).run(
        [
          'db',
          'sign',
          '--contract',
          'staging',
          '--advance-ref',
          'production',
          '--config',
          'custom.config.ts',
          '--json',
        ],
        { cwd: dir },
      ),
    );

    expect(run.exitCode).toBe(2);
    expect(settledError(run)).toMatchObject({
      nextActions: [
        {
          kind: 'run-command',
          command:
            'prisma-test db sign --contract staging --advance-ref production --config custom.config.ts',
        },
      ],
    });
  });

  it('also names the spaces it did not sign', async () => {
    mocks.dbSign.mockResolvedValue(
      ok({
        changePolicy: ['migrate', 'reconcile'],
        spaces: [
          signedSpace('app', HASH_A),
          failedSpace('pgvector', HASH_EXT),
          conflictSpace('audit', HASH_EXT),
        ],
      }),
    );
    const dir = await projectDir();

    const run = await withReadOnlyAppRefs(dir, () =>
      harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir }),
    );

    expect(run.exitCode).toBe(2);
    expect(settledError(run)).toMatchObject({
      why: expect.stringMatching(
        /^The database was signed: the contract signature of space "app" holds its contract\. Space "pgvector" was not signed, because its schema does not satisfy its contract\. Space "audit" was not signed, because its signature changed while db sign ran\. These refs were not written: ref "db" of space "app" \(.*EACCES.*\)\.$/,
      ),
      meta: {
        signedSpaces: ['app'],
        failedSpaces: ['pgvector'],
        conflictSpaces: ['audit'],
        unwrittenRefs: [{ space: 'app', name: 'db', hash: HASH_A }],
        advancedRefs: [],
      },
    });
  });

  it('says a space it did not sign because the database lacks capabilities was refused for that', async () => {
    mocks.dbSign.mockResolvedValue(
      ok({
        changePolicy: ['migrate', 'reconcile'],
        spaces: [signedSpace('app', HASH_A), failedSpace('pgvector', HASH_EXT, NOT_PROVIDED)],
      }),
    );
    const dir = await projectDir();

    const run = await withReadOnlyAppRefs(dir, () =>
      harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir }),
    );

    expect(run.exitCode).toBe(2);
    expect(settledError(run)).toMatchObject({
      why: expect.stringMatching(
        /^The database was signed: the contract signature of space "app" holds its contract\. Space "pgvector" was not signed, because the database does not provide what its contract requires\. These refs were not written: ref "db" of space "app" \(.*EACCES.*\)\.$/,
      ),
      meta: {
        signedSpaces: ['app'],
        failedSpaces: [],
        lackingSpaces: ['pgvector'],
        conflictSpaces: [],
      },
    });
  });

  it('keeps a refused space, its missing invariants and its finding', async () => {
    const refused: DbSignSpaceOutcome = {
      space: 'pgvector',
      status: 'missing-invariants',
      contract: { storageHash: HASH_EXT, profileHash: PROFILE_HASH },
      missingInvariants: ['pgvector:install-vector-v1'],
    };
    mocks.dbSign.mockResolvedValue(
      ok({ changePolicy: ['migrate', 'reconcile'], spaces: [signedSpace('app', HASH_A), refused] }),
    );
    const dir = await projectDir();

    const run = await withReadOnlyAppRefs(dir, () =>
      harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir }),
    );

    expect(run.exitCode).toBe(2);
    expect(settledError(run)).toMatchObject({
      why: expect.stringMatching(
        /^The database was signed: the contract signature of space "app" holds its contract\. Space "pgvector" was not signed, because its signature does not record invariants its head ref requires\. These refs were not written: ref "db" of space "app" \(.*EACCES.*\)\.$/,
      ),
      nextActions: [
        {
          kind: 'run-command',
          label: 'Sign again to write the refs that were not written',
          command: 'prisma-test db sign',
        },
        {
          kind: 'run-command',
          label: 'Run the migrations that provide the missing invariants, then sign again',
          command: 'prisma-test db migrate',
        },
      ],
      meta: {
        signedSpaces: ['app'],
        failedSpaces: [],
        conflictSpaces: [],
        refusedSpaces: [{ space: 'pgvector', missingInvariants: ['pgvector:install-vector-v1'] }],
      },
    });
    expect(
      Reflect.get(Object(envelopeOf(run)), 'diagnostics').map(
        (diagnostic: { readonly code: string }) => diagnostic.code,
      ),
    ).toEqual(['MIGRATION.SIGN_INVARIANTS_MISSING']);
  });

  it('offers no db migrate for missing invariants while the database does not provide what a contract requires', async () => {
    const refusedAndLacking: DbSignSpaceOutcome = {
      space: 'pgvector',
      status: 'missing-invariants',
      contract: { storageHash: HASH_EXT, profileHash: PROFILE_HASH },
      missingInvariants: ['pgvector:install-vector-v1'],
      schema: NOT_PROVIDED,
    };
    mocks.dbSign.mockResolvedValue(
      ok({
        changePolicy: ['migrate', 'reconcile'],
        spaces: [signedSpace('app', HASH_A), refusedAndLacking],
      }),
    );
    const dir = await projectDir();

    const run = await withReadOnlyAppRefs(dir, () =>
      harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir }),
    );

    expect(run.exitCode).toBe(2);
    const error = settledError(run);
    expect(error).toMatchObject({
      why: expect.stringMatching(
        /^The database was signed: the contract signature of space "app" holds its contract\. Space "pgvector" was not signed, because the database does not provide what its contract requires\. Space "pgvector" was not signed, because its signature does not record invariants its head ref requires\. These refs were not written: ref "db" of space "app" \(.*EACCES.*\)\.$/,
      ),
      meta: {
        signedSpaces: ['app'],
        failedSpaces: [],
        lackingSpaces: ['pgvector'],
        conflictSpaces: [],
        refusedSpaces: [{ space: 'pgvector', missingInvariants: ['pgvector:install-vector-v1'] }],
      },
    });
    expect(Reflect.get(Object(error), 'nextActions')).toEqual([
      {
        kind: 'run-command',
        label: 'Sign again to write the refs that were not written',
        command: 'prisma-test db sign',
      },
    ]);
  });

  it('keeps the finding of each space it did not sign', async () => {
    mocks.dbSign.mockResolvedValue(
      ok({
        changePolicy: ['migrate', 'reconcile'],
        spaces: [
          signedSpace('app', HASH_A),
          failedSpace('pgvector', HASH_EXT),
          conflictSpace('audit', HASH_EXT),
        ],
      }),
    );
    const dir = await projectDir();

    const run = await withReadOnlyAppRefs(dir, () =>
      harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir }),
    );

    expect(
      Reflect.get(Object(envelopeOf(run)), 'diagnostics').map(
        (diagnostic: { readonly code: string }) => diagnostic.code,
      ),
    ).toEqual(['CONTRACT.SCHEMA_VERIFICATION_FAILED', 'MIGRATION.CONCURRENT_CHANGE']);
  });
});
