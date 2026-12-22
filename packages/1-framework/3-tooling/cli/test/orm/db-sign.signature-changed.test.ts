import { writeRef } from '@internal/migration-tools/refs';
import { ok } from '@internal/utils/result';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CONNECTION,
  cleanupProjectDirs,
  conflictSpace,
  conflictSpaceResult,
  diagnosticsOf,
  failedSpace,
  HASH_A,
  HASH_EXT,
  HASH_MOVED,
  HASH_PREVIOUS,
  harness,
  mocks,
  notSignedErrorOf,
  ormConfig,
  projectDir,
  refsDirOf,
  resetMocks,
  signedSpace,
  signedSpaceResult,
  signSummaryOf,
} from './db-sign-fixtures';

beforeEach(resetMocks);
afterEach(cleanupProjectDirs);

describe('db sign when a signature changes while it runs', () => {
  function appChangedExtensionSigns() {
    mocks.dbSign.mockResolvedValue(
      ok({
        changePolicy: ['migrate', 'reconcile'],
        spaces: [conflictSpace('app', HASH_A), signedSpace('pgvector', HASH_EXT)],
      }),
    );
  }

  it('fails at exit 2, signs the other spaces, advances only their refs and lists how every space ended', async () => {
    const dir = await projectDir();
    appChangedExtensionSigns();

    const run = await harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir });

    expect(signSummaryOf(run)).toBe(
      'Contract signature of space "app" changed while db sign ran; signed "pgvector"',
    );
    expect(notSignedErrorOf(run)).toEqual({
      exitCode: 2,
      code: 'MIGRATION.SIGN_SPACES_NOT_SIGNED',
      meta: {
        spaces: [conflictSpaceResult('app', HASH_A), signedSpaceResult('pgvector', HASH_EXT)],
        advancedRefs: [{ spaceId: 'pgvector', name: 'db', hash: HASH_EXT }],
      },
    });
  });

  it('names schema failures and changed signatures together', async () => {
    const dir = await projectDir();
    mocks.dbSign.mockResolvedValue(
      ok({
        changePolicy: ['migrate', 'reconcile'],
        spaces: [failedSpace('app', HASH_A), conflictSpace('pgvector', HASH_EXT)],
      }),
    );

    const run = await harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir });

    expect(run.exitCode).toBe(2);
    expect(signSummaryOf(run)).toBe(
      'Database schema does not satisfy contract for space "app"; contract signature of space "pgvector" changed while db sign ran; signed nothing',
    );
    expect(notSignedErrorOf(run).meta).toMatchObject({ advancedRefs: [] });
  });

  it('carries an error diagnostic that says what changed and to sign again', async () => {
    const dir = await projectDir();
    appChangedExtensionSigns();

    const run = await harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir });

    expect(diagnosticsOf(run)).toEqual([
      {
        code: 'MIGRATION.CONCURRENT_CHANGE',
        severity: 'error',
        summary: 'Contract signature of space "app" changed while db sign ran',
        why: `Another process, such as migrate, changed the contract signature from ${HASH_PREVIOUS} to ${HASH_MOVED} after db sign read it, so db sign did not sign the space.`,
        nextActions: [
          {
            kind: 'run-command',
            label: 'Sign again once the other process has finished',
            command: 'prisma-test db sign',
          },
        ],
        meta: {
          reason: 'storageHash',
          spaceId: 'app',
          expectedStorageHash: HASH_PREVIOUS,
          foundStorageHash: HASH_MOVED,
          destinationStorageHash: HASH_A,
        },
      },
    ]);
  });

  it('says the signature was changed and changed back when it holds the hash read before', async () => {
    const dir = await projectDir();
    const previous = { storageHash: HASH_PREVIOUS, profileHash: 'profile' };
    mocks.dbSign.mockResolvedValue(
      ok({
        changePolicy: ['migrate', 'reconcile'],
        spaces: [
          { ...conflictSpace('app', HASH_A), expected: previous, found: previous },
          signedSpace('pgvector', HASH_EXT),
        ],
      }),
    );

    const run = await harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir });

    expect(diagnosticsOf(run)).toMatchObject([
      {
        code: 'MIGRATION.CONCURRENT_CHANGE',
        why: 'Another process changed the contract signature and changed it back while db sign was writing it, so db sign did not sign the space.',
        meta: {
          reason: 'signatureChanged',
          spaceId: 'app',
          expectedStorageHash: HASH_PREVIOUS,
          foundStorageHash: HASH_PREVIOUS,
          destinationStorageHash: HASH_A,
        },
      },
    ]);
  });

  it('reports a signature whose profile hash alone moved as moved, not changed back', async () => {
    const dir = await projectDir();
    const previous = { storageHash: HASH_PREVIOUS, profileHash: 'profile' };
    mocks.dbSign.mockResolvedValue(
      ok({
        changePolicy: ['migrate', 'reconcile'],
        spaces: [
          {
            ...conflictSpace('app', HASH_A),
            expected: previous,
            found: { storageHash: HASH_PREVIOUS, profileHash: 'other-profile' },
          },
          signedSpace('pgvector', HASH_EXT),
        ],
      }),
    );

    const run = await harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir });

    expect(diagnosticsOf(run).map(({ code, meta }) => ({ code, meta }))).toEqual([
      {
        code: 'MIGRATION.CONCURRENT_CHANGE',
        meta: {
          reason: 'storageHash',
          spaceId: 'app',
          expectedStorageHash: HASH_PREVIOUS,
          foundStorageHash: HASH_PREVIOUS,
          destinationStorageHash: HASH_A,
        },
      },
    ]);
  });

  it('repeats the contract and ref arguments in the command to sign again', async () => {
    const dir = await projectDir();
    await writeRef(refsDirOf(dir), 'production', { hash: HASH_A, invariants: [] });
    appChangedExtensionSigns();

    const run = await harness(ormConfig()).run(
      ['db', 'sign', 'production', '--advance-ref', 'production', '--json'],
      { cwd: dir },
    );

    expect(diagnosticsOf(run)).toMatchObject([
      {
        code: 'MIGRATION.CONCURRENT_CHANGE',
        nextActions: [
          { command: 'prisma-test db sign --contract production --advance-ref production' },
        ],
      },
    ]);
  });

  it('repeats the config and database arguments in the command to sign again', async () => {
    const dir = await projectDir();
    appChangedExtensionSigns();

    const run = await harness(ormConfig()).run(
      ['db', 'sign', '--config', 'custom.config.ts', '--db', CONNECTION, '--json'],
      { cwd: dir },
    );

    expect(diagnosticsOf(run)).toMatchObject([
      {
        code: 'MIGRATION.CONCURRENT_CHANGE',
        nextActions: [{ command: 'prisma-test db sign --config custom.config.ts --db <url>' }],
      },
    ]);
  });

  it('repeats --no-advance-ref in the command to sign again', async () => {
    const dir = await projectDir();
    appChangedExtensionSigns();

    const run = await harness(ormConfig()).run(['db', 'sign', '--no-advance-ref', '--json'], {
      cwd: dir,
    });

    expect(diagnosticsOf(run)).toMatchObject([
      {
        code: 'MIGRATION.CONCURRENT_CHANGE',
        nextActions: [{ command: 'prisma-test db sign --no-advance-ref' }],
      },
    ]);
  });

  it('prints the signature it verified and the signature it found in the human output', async () => {
    const dir = await projectDir();
    appChangedExtensionSigns();

    const run = await harness(ormConfig()).run(['db', 'sign', '--no-advance-ref'], {
      cwd: dir,
      isTty: { stdout: true },
    });

    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain(`from ${HASH_PREVIOUS} to ${HASH_MOVED}`);
  });

  it('spells the changed-signature exit code in --help', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'sign', '--help'], { cwd: dir });

    expect(`${run.stdout}${run.stderr}`).toContain('its signature changed while db sign ran');
  });

  it('hands the control client the invocation, so a refusal repeats the --db the user gave', async () => {
    const dir = await projectDir();
    mocks.dbSign.mockResolvedValue(
      ok({ changePolicy: ['migrate', 'reconcile'], spaces: [signedSpace('app', HASH_A)] }),
    );

    await harness(ormConfig()).run(['db', 'sign', '--db', CONNECTION, '--json'], { cwd: dir });

    expect(mocks.dbSign.mock.calls[0]?.[0].invocation).toMatchObject({ dbGiven: true });
  });
});
