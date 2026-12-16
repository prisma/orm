import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { asNamespaceId } from '@internal/contract/types';
import { writeRef } from '@internal/migration-tools/refs';
import { notOk, ok } from '@internal/utils/result';
import { structuredError } from '@internal/utils/structured-error';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accessChangeQuestion,
  dataLossQuestion,
  type PlanAnswer,
  type PlanQuestion,
} from '../../src/control-api/statements/plan-questions';
import type { ControlClient, DbUpdateOptions } from '../../src/control-api/types';
import { BIN_GROUPS, createBinCommands } from '../../src/orm/cli';
import { createOrmTestCli } from '../helpers/orm-test-cli';
import { createTestProjectDir, writeProjectManifest } from '../utils/test-project-dir';

const mocks = {
  connect: vi.fn(),
  readSignature: vi.fn(),
  dbUpdate: vi.fn(),
  renderContractDts: vi.fn(),
  close: vi.fn(),
};

/** The command tree mounted over a control-client double instead of the real client. */
const commands = createBinCommands(
  () =>
    ({
      connect: mocks.connect,
      readSignature: mocks.readSignature,
      dbUpdate: mocks.dbUpdate,
      renderContractDts: mocks.renderContractDts,
      close: mocks.close,
    }) as unknown as ControlClient,
);
const groups = BIN_GROUPS;

afterAll(() => {
  for (const dir of projectDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const DESCRIPTOR = { familyId: 'sql', targetId: 'postgres', version: '1.0.0', create: () => ({}) };

const DEST_HASH = 'd'.repeat(64);
const SIGNATURE_HASH = 'a'.repeat(64);
const CONNECTION = 'postgres://user:secret@localhost:5432/appdb';

let projectDir: string;
const projectDirs: string[] = [];

/** The contracts the questions name subjects in: the origin has Legacy and User, the destination User. */
const origin = {
  domain: {
    namespaces: {
      app: {
        models: {
          Legacy: { fields: {}, relations: {}, storage: {} },
          User: { fields: {}, relations: {}, storage: {} },
        },
      },
    },
  },
  storage: { namespaces: {} },
};
const destination = {
  domain: { namespaces: { app: { models: { User: { fields: {}, relations: {}, storage: {} } } } } },
  storage: { namespaces: {} },
};
const contracts = {
  origin,
  destination,
  statements: [],
  canConvert: false,
  originKnown: true,
  temporaryValues: [],
};

/** One question of each kind, across two spaces: an extension's recorded drop is a storage subject. */
function planQuestions(): readonly PlanQuestion[] {
  return [
    dataLossQuestion(
      {
        operationIndex: 0,
        label: 'Drop table "audit_old"',
        subject: { kind: 'storage', name: 'audit_old' },
        loss: 'drop',
      },
      contracts,
    ),
    dataLossQuestion(
      {
        operationIndex: 1,
        label: 'Drop table "Legacy"',
        subject: { kind: 'model', namespaceId: asNamespaceId('app'), model: 'Legacy' },
        loss: 'drop',
      },
      contracts,
    ),
    accessChangeQuestion(
      {
        operationIndex: 2,
        label: 'Disable row-level security on "User"',
        subject: { kind: 'model', namespaceId: asNamespaceId('app'), model: 'User' },
        widens: true,
      },
      contracts,
    ),
  ];
}

/** The control API's shape: an apply asks its questions, then applies; a dry run asks nothing. */
function askThenApply(questions: () => readonly PlanQuestion[]) {
  return async (options: DbUpdateOptions) => {
    if (options.mode === 'apply') {
      answers.push(...(await options.answerQuestions(questions())));
    }
    return ok(applySuccess(options.mode));
  };
}

const answers: (PlanAnswer | undefined)[] = [];

beforeEach(() => {
  projectDir = createTestProjectDir('orm-db-update-consent');
  projectDirs.push(projectDir);
  writeProjectManifest(projectDir);
  writeFileSync(
    join(projectDir, 'contract.json'),
    JSON.stringify({ formatVersion: 1, storage: { storageHash: SIGNATURE_HASH } }),
  );
  writeFileSync(join(projectDir, 'contract.d.ts'), 'export type Contract = never;\n');
  answers.splice(0);
  mocks.connect.mockReset().mockResolvedValue(undefined);
  mocks.readSignature.mockReset().mockResolvedValue(null);
  mocks.close.mockReset().mockResolvedValue(undefined);
  mocks.dbUpdate.mockReset().mockImplementation(askThenApply(planQuestions));
  mocks.renderContractDts
    .mockReset()
    .mockResolvedValue(ok({ contractDts: 'export type Contract = never;\n' }));
});

function ormConfig(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    family: {
      kind: 'family',
      id: 'sql',
      familyId: 'sql',
      version: '1.0.0',
      emission: {},
      create: () => ({}),
    },
    target: { ...DESCRIPTOR, kind: 'target', id: 'postgres', migrations: {} },
    adapter: { ...DESCRIPTOR, kind: 'adapter', id: 'pg' },
    driver: { ...DESCRIPTOR, kind: 'driver', id: 'pg-driver' },
    db: { connection: CONNECTION },
    contract: {
      source: { format: 'typescript', inputs: [], load: async () => ({}) },
      output: join(projectDir, 'contract.json'),
      typesModule: '@acme/orm-db/contract-types',
    },
    ...overrides,
  };
}

function applySuccess(mode: 'plan' | 'apply'): Record<string, unknown> {
  return {
    mode,
    destination: { storageHash: DEST_HASH },
    plan: {
      operations: [{ id: 'op-2', label: 'Drop table "Legacy"', operationClass: 'destructive' }],
    },
    ...(mode === 'apply' ? { execution: { operationsPlanned: 1, operationsExecuted: 1 } } : {}),
    signature: { storageHash: SIGNATURE_HASH },
    appliedStatements: [],
    dataLoss: [],
    accessChanges: [],
    temporaryValues: [],
    summary: 'Database updated',
  };
}

function harness(config: Record<string, unknown> = ormConfig()) {
  return createOrmTestCli({ commands, groups, orm: config });
}

describe('db update questions', () => {
  it('refuses where nobody can answer, listing every question across spaces with its flags', async () => {
    const run = await harness().run(['db', 'update', '--json'], { cwd: projectDir });

    expect(run.exitCode).toBe(2);
    const envelope = run.envelope as {
      readonly error: { readonly code: string; readonly nextActions: unknown };
    };
    expect(envelope.error.code).toBe('CLI.CONSENT_REQUIRED');
    const actions = JSON.stringify(envelope.error.nextActions);
    for (const flag of [
      '--delete audit_old',
      '--delete Legacy',
      "--rename 'Legacy:<new name>'",
      '--allow User',
    ]) {
      expect(actions).toContain(flag);
    }
    expect(actions).not.toContain('--rename audit_old');
    expect(actions).not.toContain('--delete User');
  });

  it('gives a value the subject it equals when another subject is its prefix', async () => {
    mocks.dbUpdate.mockImplementation(
      askThenApply(() => [
        dataLossQuestion(
          {
            operationIndex: 0,
            label: 'Drop table "Legacy"',
            subject: { kind: 'model', namespaceId: asNamespaceId('app'), model: 'Legacy' },
            loss: 'drop',
          },
          contracts,
        ),
        dataLossQuestion(
          {
            operationIndex: 1,
            label: 'Drop table "Legacy:x"',
            subject: { kind: 'storage', name: 'Legacy:x' },
            loss: 'drop',
          },
          contracts,
        ),
      ]),
    );

    const run = await harness().run(
      ['db', 'update', '--delete', 'Legacy:x', '--delete', 'Legacy', '--json'],
      { cwd: projectDir },
    );

    expect(run.exitCode).toBe(0);
    expect(answers).toEqual([
      { verb: 'delete', text: 'Legacy' },
      { verb: 'delete', text: 'Legacy:x' },
    ]);
  });

  it('applies once every question is answered with flags', async () => {
    const run = await harness().run(
      ['db', 'update', '--delete', 'audit_old', '--delete', 'Legacy', '--allow', 'User', '--json'],
      { cwd: projectDir },
    );

    expect(run.exitCode).toBe(0);
    expect(answers).toEqual([
      { verb: 'delete', text: 'audit_old' },
      { verb: 'delete', text: 'Legacy' },
      { verb: 'allow', text: 'User' },
    ]);
  });

  it('refuses an apply that widens access without --allow', async () => {
    const run = await harness().run(
      ['db', 'update', '--delete', 'audit_old', '--delete', 'Legacy', '--json'],
      { cwd: projectDir },
    );

    expect(run.envelope).toMatchObject({
      error: {
        code: 'CLI.CONSENT_REQUIRED',
        meta: { unanswered: [{ subject: 'User', verbs: ['allow'] }] },
      },
    });
  });

  it('takes typed answers', async () => {
    const run = await harness().run(['db', 'update', '--json'], {
      cwd: projectDir,
      isTty: { stdin: true },
      answers: ['delete', 'delete', 'allow'],
    });

    expect(run.exitCode).toBe(0);
    expect(answers.map((answer) => answer?.verb)).toEqual(['delete', 'delete', 'allow']);
  });

  it('does not take --confirm or --yes as an answer', async () => {
    const confirmed = await harness().run(['db', 'update', '--confirm', 'appdb', '--json'], {
      cwd: projectDir,
    });
    const yes = await harness().run(['db', 'update', '--yes', '--json'], {
      cwd: projectDir,
      isTty: { stdin: true },
    });

    expect([confirmed.envelope, yes.envelope]).toMatchObject([
      { error: { code: 'CLI.CONSENT_REQUIRED' } },
      { error: { code: 'CLI.CONSENT_REQUIRED' } },
    ]);
  });

  it('refuses a --delete of what a --rename of the same run renames, before it plans anything', async () => {
    const run = await harness().run(
      [
        'db',
        'update',
        '--rename',
        'Status.ARCHIVED:Status.RETIRED',
        '--delete',
        'Status.ARCHIVED',
        '--json',
      ],
      { cwd: projectDir },
    );

    expect(run.exitCode).not.toBe(0);
    expect(run.envelope).toMatchObject({
      error: {
        code: 'MIGRATION.STATEMENT_INVALID',
        why: '--delete Status.ARCHIVED names what --rename Status.ARCHIVED:Status.RETIRED renames in the same run, so it cannot also be deleted.',
      },
    });
    expect(mocks.dbUpdate).not.toHaveBeenCalled();
  });

  it('refuses --backfill before it plans anything, naming migration plan and keeping a two-name --convert for the control API to resolve', async () => {
    mocks.readSignature.mockResolvedValueOnce({ storageHash: 'c'.repeat(64) });
    await writeRef(join(projectDir, 'migrations', 'app', 'refs'), 'db', {
      hash: 'c'.repeat(64),
      invariants: [],
    });
    const run = await harness().run(
      [
        'db',
        'update',
        '--rename',
        'User.years:User.age',
        '--convert',
        'User.age',
        '--allow',
        'User',
        '--backfill',
        'User.email',
        '--json',
      ],
      { cwd: projectDir },
    );

    expect(run.exitCode).not.toBe(0);
    expect(run.envelope).toMatchObject({
      error: {
        code: 'MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE',
        nextActions: [
          expect.objectContaining({
            command:
              'prisma-test migration plan --from db --rename User.years:User.age --convert User.age --backfill User.email',
          }),
          expect.anything(),
        ],
        meta: { statements: [{ verb: 'backfill', text: 'User.email' }] },
      },
    });
    expect(mocks.dbUpdate).not.toHaveBeenCalled();
  });

  it('names the migration it could not read when it cannot suggest a migration plan', async () => {
    mocks.readSignature.mockResolvedValueOnce({ storageHash: 'c'.repeat(64) });
    const packageDir = join(projectDir, 'migrations', 'app', '20260101T0000_init');
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(join(packageDir, 'migration.json'), '{ not json');
    writeFileSync(join(packageDir, 'ops.json'), '[]');
    const run = await harness().run(['db', 'update', '--backfill', 'User.email', '--json'], {
      cwd: projectDir,
    });

    expect(JSON.stringify(run.envelope)).toContain(
      `The CLI could not read the migrations: Failed to parse \\"${join(packageDir, 'migration.json')}\\"`,
    );
  });

  it('warns that it plans without the origin snapshot it could not read, in words for every family', async () => {
    const snapshotPath = join(
      projectDir,
      'migrations',
      'snapshots',
      SIGNATURE_HASH,
      'contract.json',
    );
    mocks.dbUpdate.mockImplementation(async (options: DbUpdateOptions) => {
      options.onUnreadableOrigin?.({ path: snapshotPath, reason: 'zzz must be removed' });
      return ok(applySuccess(options.mode));
    });

    const run = await harness().run(['db', 'update', '--dry-run', '--json'], { cwd: projectDir });

    expect(run.exitCode).toBe(0);
    expect(run.events).toContainEqual({
      kind: 'message',
      severity: 'warn',
      text: `Could not read the contract snapshot migrations/snapshots/${SIGNATURE_HASH}/contract.json, which holds the contract the database is at: zzz must be removed. db update plans without it, so the questions about data it would lose name what they remove by its storage name, and a rename statement cannot be resolved.`,
    });
  });

  describe('a migration the run applies whose snapshot it cannot read', () => {
    const snapshotPath = () =>
      join(projectDir, 'migrations', 'snapshots', SIGNATURE_HASH, 'contract.json');
    const reportUnreadable = () =>
      mocks.dbUpdate.mockImplementation(async (options: DbUpdateOptions) => {
        options.onUnrecordedSnapshot?.({
          spaceId: 'pgvector',
          dirName: '20260101T0000_init',
          path: snapshotPath(),
          reason: `Failed to parse "${snapshotPath()}": Unexpected token`,
        });
        return ok(applySuccess(options.mode));
      });
    const why = `Its contract snapshot cannot be read: Failed to parse "migrations/snapshots/${SIGNATURE_HASH}/contract.json": Unexpected token. db update applied the migration without its contract, so Prisma Studio and the Console cannot show the schema it leads to.`;

    it('is a warning of the result, since the database records no contract for it', async () => {
      reportUnreadable();

      const run = await harness().run(['db', 'update', '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(0);
      expect(run.envelope).toMatchObject({
        diagnostics: [
          {
            code: 'MIGRATION.CONTRACT_NOT_STORED',
            severity: 'warn',
            summary: 'The contract of migration pgvector/20260101T0000_init was not stored',
            why,
          },
        ],
      });
    });

    it('is a message before the error of a failed run, which may not have applied the migration', async () => {
      mocks.dbUpdate.mockImplementation(async (options: DbUpdateOptions) => {
        options.onUnrecordedSnapshot?.({
          spaceId: 'pgvector',
          dirName: '20260101T0000_init',
          path: snapshotPath(),
          reason: 'not JSON',
        });
        return notOk(structuredError('MIGRATION.EXECUTION_FAILED', 'permission denied'));
      });

      const run = await harness().run(['db', 'update', '--json'], { cwd: projectDir });

      expect(run.events).toContainEqual({
        kind: 'message',
        severity: 'warn',
        text: `The contract of migration pgvector/20260101T0000_init cannot be stored. Its contract snapshot migrations/snapshots/${SIGNATURE_HASH}/contract.json cannot be read: not JSON. If db update applied the migration before it failed, it did so without its contract, so Prisma Studio and the Console cannot show the schema it leads to. Restore the snapshot from version control.`,
      });
      expect(run.envelope).toMatchObject({ error: { code: 'MIGRATION.EXECUTION_FAILED' } });
    });

    it('is a message, once, before the error of a run whose call throws', async () => {
      mocks.dbUpdate.mockImplementation(async (options: DbUpdateOptions) => {
        options.onUnrecordedSnapshot?.({
          spaceId: 'pgvector',
          dirName: '20260101T0000_init',
          path: snapshotPath(),
          reason: 'not JSON',
        });
        throw new Error('COMMIT refused');
      });

      const run = await harness().run(['db', 'update', '--json'], { cwd: projectDir });

      expect(
        run.events.filter(
          (event) => event.kind === 'message' && event.text.includes('cannot be stored'),
        ),
      ).toEqual([
        {
          kind: 'message',
          severity: 'warn',
          text: `The contract of migration pgvector/20260101T0000_init cannot be stored. Its contract snapshot migrations/snapshots/${SIGNATURE_HASH}/contract.json cannot be read: not JSON. If db update applied the migration before it failed, it did so without its contract, so Prisma Studio and the Console cannot show the schema it leads to. Restore the snapshot from version control.`,
        },
      ]);
      expect(run.exitCode).not.toBe(0);
    });

    it('is printed with the warning marker and its code', async () => {
      reportUnreadable();

      const run = await harness().run(['db', 'update'], { cwd: projectDir });

      const lines = stripAnsi(run.stderr).split('\n');
      const start = lines.findIndex((line) => line.includes('[MIGRATION.CONTRACT_NOT_STORED]'));
      expect(lines.slice(start, start + 3)).toEqual([
        '⚠ [MIGRATION.CONTRACT_NOT_STORED] The contract of migration pgvector/20260101T0000_init was not stored',
        `  why: ${why}`,
        '→ Restore the snapshot from version control',
      ]);
    });
  });

  it('refuses --convert and --backfill within a few seconds when the database never answers', async () => {
    mocks.connect.mockReturnValueOnce(new Promise(() => {}));
    const started = Date.now();
    const run = await harness().run(['db', 'update', '--backfill', 'User.email', '--json'], {
      cwd: projectDir,
    });

    expect(Date.now() - started).toBeLessThan(5000);
    expect(run.envelope).toMatchObject({
      error: {
        code: 'MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE',
        why: expect.stringContaining(
          'The CLI could not read the database within 3 seconds to find the contract it is at. A plan from `@empty` creates every model, so its statements name nothing it can resolve.',
        ),
        nextActions: [{ kind: 'user-choice', label: 'Run db update without these statements' }],
      },
    });
  }, 10_000);

  it('refuses --convert and --backfill when the database cannot be reached, opening only an existing database', async () => {
    mocks.connect.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:1'));
    const run = await harness().run(['db', 'update', '--backfill', 'User.email', '--json'], {
      cwd: projectDir,
    });

    expect(run.envelope).toMatchObject({
      error: {
        code: 'MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE',
        why: expect.stringContaining(
          'The CLI could not read the database: connect ECONNREFUSED 127.0.0.1:1. A plan from `@empty` creates every model, so its statements name nothing it can resolve.',
        ),
        nextActions: [{ kind: 'user-choice', label: 'Run db update without these statements' }],
      },
    });
    expect(mocks.connect).toHaveBeenCalledWith(expect.anything(), {
      existingDatabaseOnly: true,
      connectTimeoutMs: 3000,
    });
    expect(mocks.dbUpdate).not.toHaveBeenCalled();
  });

  it('refuses a --delete no question asks about', async () => {
    mocks.dbUpdate.mockReset().mockImplementation(askThenApply(() => []));

    const run = await harness().run(['db', 'update', '--delete', 'Nope', '--json'], {
      cwd: projectDir,
    });

    expect(run.envelope).toMatchObject({ error: { code: 'CLI.CONSENT_UNUSED' } });
  });

  it('hands a --convert with one or two names to the control API, which tells a variant from a field', async () => {
    const run = await harness().run(
      ['db', 'update', '--dry-run', '--convert', 'Bug', '--convert', 'app.Epic', '--json'],
      { cwd: projectDir },
    );

    expect(run.exitCode).toBe(0);
    expect(mocks.dbUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        statements: [
          { verb: 'convert', text: 'Bug' },
          { verb: 'convert', text: 'app.Epic' },
        ],
      }),
    );
  });

  it('refuses a --convert with three names before it plans anything, since it names a field', async () => {
    const run = await harness().run(['db', 'update', '--convert', 'app.User.age', '--json'], {
      cwd: projectDir,
    });

    expect(run.envelope).toMatchObject({
      error: {
        code: 'MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE',
        meta: { statements: [{ verb: 'convert', text: 'app.User.age' }] },
      },
    });
    expect(mocks.dbUpdate).not.toHaveBeenCalled();
  });

  it('asks nothing on a dry run, and hands it the delete and allow flags to check', async () => {
    const run = await harness().run(
      ['db', 'update', '--dry-run', '--delete', 'Legacy', '--allow', 'User', '--json'],
      { cwd: projectDir },
    );

    expect(run.exitCode).toBe(0);
    expect(answers).toEqual([]);
    expect(mocks.dbUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'plan',
        statements: [
          { verb: 'delete', text: 'Legacy' },
          { verb: 'allow', text: 'User' },
        ],
      }),
    );
  });

  it('keeps every statement in the retry command when no connection is configured', async () => {
    const run = await harness({ ...ormConfig(), db: undefined }).run(
      [
        'db',
        'update',
        '--rename',
        'Profile:User',
        '--delete',
        'Legacy',
        '--allow',
        'User',
        '--json',
      ],
      { cwd: projectDir },
    );

    expect(run.envelope).toMatchObject({
      error: {
        code: 'CONFIG.DB_CONNECTION_REQUIRED',
        nextActions: [
          expect.objectContaining({
            label: expect.stringContaining(
              'prisma-test db update --rename Profile:User --delete Legacy --allow User --db $DATABASE_URL',
            ),
          }),
        ],
      },
    });
  });
});
