import { ok } from '@internal/utils/result';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbSignSpaceOutcome } from '../../src/control-api/operations/db-sign';
import {
  cleanupProjectDirs,
  DATABASE_NOT_PROVIDED,
  DRIFTED,
  diagnosticsOf,
  failedSpace,
  HASH_A,
  HASH_EXT,
  harness,
  MISSING_COLUMN,
  mocks,
  NOT_PROVIDED,
  notSignedErrorOf,
  OLDER_THAN_SUPPORTED,
  ormConfig,
  PROFILE_HASH,
  projectDir,
  refHashOf,
  resetMocks,
  signedSpace,
  signedSpaceResult,
  signSummaryOf,
} from './db-sign-fixtures';

beforeEach(resetMocks);
afterEach(cleanupProjectDirs);

const INSTALL_VECTOR = 'pgvector:install-vector-v1';

const refused: DbSignSpaceOutcome = {
  space: 'pgvector',
  status: 'missing-invariants',
  contract: { storageHash: HASH_EXT, profileHash: PROFILE_HASH },
  missingInvariants: [INSTALL_VECTOR],
};

const signed = signedSpace('app', HASH_A);

describe('db sign refusing a space whose signature lacks a required invariant', () => {
  beforeEach(() => {
    mocks.dbSign.mockResolvedValue(
      ok({ changePolicy: ['migrate', 'reconcile'], spaces: [signed, refused] }),
    );
  });

  it('fails at exit 2, signs the other space, advances only its ref and lists how every space ended', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir });

    expect(signSummaryOf(run)).toBe(
      'Space "pgvector" requires invariants its contract signature does not record; signed "app"',
    );
    expect(notSignedErrorOf(run)).toEqual({
      exitCode: 2,
      code: 'MIGRATION.SIGN_SPACES_NOT_SIGNED',
      meta: {
        spaces: [
          signedSpaceResult('app', HASH_A),
          {
            spaceId: 'pgvector',
            outcome: 'missing-invariants',
            contract: { storageHash: HASH_EXT, profileHash: PROFILE_HASH },
            missingInvariants: [INSTALL_VECTOR],
          },
        ],
        advancedRefs: [{ spaceId: 'app', name: 'db', hash: HASH_A }],
      },
    });
    expect(await refHashOf(dir, 'db', 'pgvector')).toBeUndefined();
  });

  it('names the space and each missing invariant, and says to run db migrate', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir });

    expect(diagnosticsOf(run)).toEqual([
      {
        code: 'MIGRATION.SIGN_INVARIANTS_MISSING',
        severity: 'error',
        summary: 'Space "pgvector" requires invariants its contract signature does not record',
        why: `The head ref of space "pgvector" requires the invariant "${INSTALL_VECTOR}", which the database's contract signature does not record. An invariant records that a migration ran, and \`db sign\` never runs migrations, so it did not sign this space.`,
        nextActions: [
          {
            kind: 'run-command',
            label: 'Run the migrations that provide the invariants, then sign again',
            command: 'prisma-test db migrate',
          },
        ],
        meta: { spaceId: 'pgvector', missingInvariants: [INSTALL_VECTOR] },
      },
    ]);
  });

  it('spells the refusal in --help', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'sign', '--help'], { cwd: dir });

    expect(`${run.stdout}${run.stderr}`).toContain(
      'requires invariants its contract signature does not record',
    );
  });
});

describe('db sign refusing a space that also fails verification', () => {
  const refusedAndDrifted: DbSignSpaceOutcome = { ...refused, schema: DRIFTED };

  beforeEach(() => {
    mocks.dbSign.mockResolvedValue(
      ok({ changePolicy: ['migrate', 'reconcile'], spaces: [signed, refusedAndDrifted] }),
    );
  });

  it('reports the missing invariants and the schema verdict', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir });

    expect(run.exitCode).toBe(2);
    expect(diagnosticsOf(run).map((diagnostic) => diagnostic.code)).toEqual([
      'MIGRATION.SIGN_INVARIANTS_MISSING',
      'CONTRACT.SCHEMA_VERIFICATION_FAILED',
    ]);
    expect(notSignedErrorOf(run).meta).toMatchObject({
      spaces: [
        { spaceId: 'app' },
        {
          spaceId: 'pgvector',
          outcome: 'missing-invariants',
          missingInvariants: [INSTALL_VECTOR],
          issues: [MISSING_COLUMN],
        },
      ],
    });
    expect(signSummaryOf(run)).toBe(
      'Space "pgvector" requires invariants its contract signature does not record; Database schema does not satisfy contract for space "pgvector"; signed "app"',
    );
  });
});

describe('db sign refusing a space whose database also does not provide what its contract requires', () => {
  const refusedAndLacking: DbSignSpaceOutcome = { ...refused, schema: NOT_PROVIDED };

  beforeEach(() => {
    mocks.dbSign.mockResolvedValue(
      ok({ changePolicy: ['migrate', 'reconcile'], spaces: [signed, refusedAndLacking] }),
    );
  });

  it('offers no command that changes the database, db migrate included', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir });

    expect(diagnosticsOf(run).map(({ code, nextActions }) => ({ code, nextActions }))).toEqual([
      { code: 'MIGRATION.SIGN_INVARIANTS_MISSING', nextActions: [] },
      { code: 'CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED', nextActions: [] },
    ]);
    expect(diagnosticsOf(run)[0]).toEqual({
      code: 'MIGRATION.SIGN_INVARIANTS_MISSING',
      severity: 'error',
      summary: 'Space "pgvector" requires invariants its contract signature does not record',
      why: `The head ref of space "pgvector" requires the invariant "${INSTALL_VECTOR}", which the database's contract signature does not record. An invariant records that a migration ran, and \`db sign\` never runs migrations, so it did not sign this space. \`db update\`, \`db init\` and \`db migrate\` refuse this database until the database or the contract is changed as the \`CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED\` refusal for this space says.`,
      nextActions: [],
      meta: { spaceId: 'pgvector', missingInvariants: [INSTALL_VECTOR] },
    });
  });

  it('says the database does not provide what the contract requires in the summary', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'sign', '--no-advance-ref', '--json'], {
      cwd: dir,
    });

    expect(signSummaryOf(run)).toBe(
      'Space "pgvector" requires invariants its contract signature does not record; the database does not provide what the contract requires for space "pgvector"; signed "app"',
    );
  });
});

describe('db sign refusing a space that lacks invariants beside another space whose database does not provide what its contract requires', () => {
  beforeEach(() => {
    mocks.dbSign.mockResolvedValue(
      ok({
        changePolicy: ['migrate', 'reconcile'],
        spaces: [failedSpace('app', HASH_A, NOT_PROVIDED), refused],
      }),
    );
  });

  it('offers no db migrate, and says why, since db update, db init and db migrate refuse the database', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir });

    expect(diagnosticsOf(run)).toEqual([
      {
        code: 'CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED',
        severity: 'error',
        summary: OLDER_THAN_SUPPORTED,
        nextActions: [],
        meta: { spaceId: 'app', schemaIssues: [DATABASE_NOT_PROVIDED] },
      },
      {
        code: 'MIGRATION.SIGN_INVARIANTS_MISSING',
        severity: 'error',
        summary: 'Space "pgvector" requires invariants its contract signature does not record',
        why: `The head ref of space "pgvector" requires the invariant "${INSTALL_VECTOR}", which the database's contract signature does not record. An invariant records that a migration ran, and \`db sign\` never runs migrations, so it did not sign this space. \`db update\`, \`db init\` and \`db migrate\` refuse this database until the database or the contract of space "app" is changed as the \`CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED\` refusal for that space says.`,
        nextActions: [],
        meta: { spaceId: 'pgvector', missingInvariants: [INSTALL_VECTOR] },
      },
    ]);
  });
});
