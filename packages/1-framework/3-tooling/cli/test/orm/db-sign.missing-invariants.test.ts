import { ok } from '@internal/utils/result';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbSignSpaceOutcome } from '../../src/control-api/operations/db-sign';
import { issueNodes } from '../../src/orm/db/verification';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import {
  cleanupProjectDirs,
  DATABASE_NOT_PROVIDED,
  DRIFTED,
  diagnosticsOf,
  envelopeOf,
  failedSpace,
  HASH_A,
  HASH_EXT,
  HASH_PREVIOUS,
  harness,
  MISSING_COLUMN,
  mocks,
  NOT_PROVIDED,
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

  it('completes at exit 4, signs the other space and advances only its ref', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'sign', '--json'], { cwd: dir });

    expect(run.exitCode).toBe(4);
    expect(envelopeOf(run)).toMatchObject({ ok: true, exitCode: 4 });
    expect(signSummaryOf(await harness(ormConfig()).run(['db', 'sign'], { cwd: dir }))).toBe(
      'Space "pgvector" requires invariants its contract signature does not record; signed "app"',
    );
    expect(resultMatchingOutputSchema('db sign', run.envelope)).toEqual({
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

  it('prints each space with its status', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'sign'], { cwd: dir });

    expect(run.stdout).toBe(`app\tupdated\t${HASH_A}\npgvector\tmissing-invariants\t${HASH_EXT}\n`);
  });

  it('draws the missing invariants under the refused space', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'sign', '--no-advance-ref'], {
      cwd: dir,
      isTty: { stdout: true },
    });

    expect(run.presented?.presentation.human[1]).toEqual({
      kind: 'tree',
      roots: [
        {
          label: [
            { text: 'app: signed ' },
            { text: HASH_A, tone: 'identifier' },
            { text: ' (was ', tone: 'muted' },
            { text: HASH_PREVIOUS, tone: 'identifier' },
            { text: ')', tone: 'muted' },
          ],
          status: 'ok',
        },
        {
          label:
            'pgvector: not signed, its contract signature does not record invariants its head ref requires',
          status: 'error',
          children: [{ label: `missing invariant: ${INSTALL_VECTOR}`, status: 'error' }],
        },
      ],
    });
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

    expect(run.exitCode).toBe(4);
    expect(diagnosticsOf(run).map((diagnostic) => diagnostic.code)).toEqual([
      'MIGRATION.SIGN_INVARIANTS_MISSING',
      'CONTRACT.SCHEMA_VERIFICATION_FAILED',
    ]);
    expect(signSummaryOf(await harness(ormConfig()).run(['db', 'sign'], { cwd: dir }))).toBe(
      'Space "pgvector" requires invariants its contract signature does not record; Database schema does not satisfy contract for space "pgvector"; signed "app"',
    );
  });

  it('draws the schema issues under the missing invariants', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'sign', '--no-advance-ref'], {
      cwd: dir,
      isTty: { stdout: true },
    });

    expect(run.presented?.presentation.human[1]).toMatchObject({
      kind: 'tree',
      roots: [
        { status: 'ok' },
        {
          label:
            'pgvector: not signed, its contract signature does not record invariants its head ref requires, and the schema does not satisfy its contract',
          status: 'error',
          children: [
            { label: `missing invariant: ${INSTALL_VECTOR}`, status: 'error' },
            ...issueNodes([MISSING_COLUMN], 'error'),
          ],
        },
      ],
    });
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

  it('says the database does not provide what the contract requires, in the summary and the label, with no schema issue under it', async () => {
    const dir = await projectDir();

    const human = await harness(ormConfig()).run(['db', 'sign', '--no-advance-ref'], {
      cwd: dir,
      isTty: { stdout: true },
    });

    expect(signSummaryOf(human)).toBe(
      'Space "pgvector" requires invariants its contract signature does not record; the database does not provide what the contract requires for space "pgvector"; signed "app"',
    );
    expect(human.presented?.presentation.human[1]).toMatchObject({
      kind: 'tree',
      roots: [
        { status: 'ok' },
        {
          label:
            'pgvector: not signed, its contract signature does not record invariants its head ref requires, and the database does not provide what its contract requires',
          status: 'error',
          children: [{ label: `missing invariant: ${INSTALL_VECTOR}`, status: 'error' }],
        },
      ],
    });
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
