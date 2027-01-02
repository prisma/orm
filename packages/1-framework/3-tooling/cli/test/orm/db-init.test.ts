import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import {
  migrationRunnerFailure,
  type SchemaDiffIssue,
  schemaCheckWhy,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { notOk, ok } from '@internal/utils/result';
import { structuredError } from '@internal/utils/structured-error';
import type { EngineEvent } from '@prisma/cli-engine';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runnerFailureFacts } from '../../src/control-api/operations/run-migration';
import type { ControlClient, DbInitOptions } from '../../src/control-api/types';
import { BIN_GROUPS, createBinCommands } from '../../src/orm/cli';
import {
  dbInitPlanningFailedError,
  dbInitRunnerFailureError,
} from '../../src/utils/db-init-failure';
import { stdoutEnvelope, stdoutErrorMeta } from '../helpers/envelope';
import { createOrmTestCli } from '../helpers/orm-test-cli';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import { reference } from '../utils/plan-origins';
import { createTestProjectDir, writeProjectManifest } from '../utils/test-project-dir';

const PLAN_CONTEXT = {
  migrationPlanOrigin: reference('@empty'),
  invocation: undefined,
  targetId: 'postgres',
};

const REFUSAL =
  'Column "at": The contract holds this default in a form its data type does not store: pg/timestamptz needs a UTC offset, but "2024-01-01 00:00:00" has none. Add Z for UTC or an offset such as +02:00, as in "2024-01-01T12:34:56Z". Re-emit the contract, then try again.';

function refusedDefault(): Error {
  return structuredError('CONTRACT.DEFAULT_INVALID', REFUSAL, {
    meta: { reason: 'default-not-canonical', column: 'at' },
  });
}

const MISSING_COLUMN: SchemaDiffIssue = {
  path: ['public', 'event', 'id'],
  expected: { id: 'id', nodeKind: 'sql-column', isEqualTo: () => false, children: () => [] },
};

const WARNING = {
  kind: 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY',
  summary: 'control policy suppressed: table "auth.x"',
};

const mocks = {
  connect: vi.fn(),
  readSignature: vi.fn(),
  dbInit: vi.fn(),
  renderContractDts: vi.fn(),
  close: vi.fn(),
};
const RENDERED_CONTRACT_DTS = '// rendered\nexport type Contract = { rendered: true };\n';
const SNAPSHOT_CONTRACT_DTS = '/* rendered */ export type Contract = { rendered: true };\n';

/** The command tree mounted over a control-client double instead of the real client. */
const commands = createBinCommands(
  () =>
    ({
      connect: mocks.connect,
      readSignature: mocks.readSignature,
      dbInit: mocks.dbInit,
      renderContractDts: mocks.renderContractDts,
      close: mocks.close,
    }) as unknown as ControlClient,
);

afterAll(() => {
  for (const dir of projectDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const DESCRIPTOR = { familyId: 'sql', targetId: 'postgres', version: '1.0.0', create: () => ({}) };

const DEST_HASH = 'd'.repeat(64);
const SIGNATURE_HASH = 'a'.repeat(64);

let projectDir: string;
const projectDirs: string[] = [];

beforeEach(() => {
  projectDir = createTestProjectDir('orm-db-init');
  projectDirs.push(projectDir);
  writeProjectManifest(projectDir);
  writeFileSync(
    join(projectDir, 'contract.json'),
    JSON.stringify({ formatVersion: 1, storage: { storageHash: SIGNATURE_HASH } }),
  );
  writeFileSync(join(projectDir, 'contract.d.ts'), 'export type Contract = never;\n');
  mocks.connect.mockReset().mockResolvedValue(undefined);
  mocks.close.mockReset().mockResolvedValue(undefined);
  mocks.readSignature.mockReset().mockResolvedValue(null);
  mocks.dbInit.mockReset().mockResolvedValue(ok(applySuccess()));
  mocks.renderContractDts.mockReset().mockResolvedValue(ok({ contractDts: RENDERED_CONTRACT_DTS }));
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
    db: { connection: 'postgres://user:secret@localhost:5432/appdb' },
    contract: {
      source: { format: 'typescript', inputs: [], load: async () => ({}) },
      output: join(projectDir, 'contract.json'),
      typesModule: '@acme/orm-db/contract-types',
    },
    ...overrides,
  };
}

function applySuccess(): Record<string, unknown> {
  return {
    mode: 'apply',
    destination: { storageHash: DEST_HASH },
    plan: {
      operations: [
        { id: 'op-1', label: 'create relation user', operationClass: 'additive' },
        { id: 'op-2', label: 'drop relation legacy', operationClass: 'destructive' },
      ],
    },
    execution: { operationsPlanned: 2, operationsExecuted: 2 },
    signature: { storageHash: SIGNATURE_HASH },
    perSpace: [
      {
        spaceId: 'app',
        kind: 'app',
        operations: [
          { id: 'op-1', label: 'create relation user', operationClass: 'additive' },
          { id: 'op-2', label: 'drop relation legacy', operationClass: 'destructive' },
        ],
        signature: { storageHash: SIGNATURE_HASH },
      },
    ],
    summary: 'Database initialized',
  };
}

function planSuccess(): Record<string, unknown> {
  return {
    mode: 'plan',
    destination: { storageHash: DEST_HASH },
    plan: {
      operations: [{ id: 'op-1', label: 'create relation user', operationClass: 'additive' }],
      preview: { statements: [{ language: 'sql', text: 'CREATE TABLE "user" (id int)' }] },
    },
    perSpace: [
      {
        spaceId: 'app',
        kind: 'app',
        operations: [{ id: 'op-1', label: 'create relation user', operationClass: 'additive' }],
      },
    ],
    summary: 'Planned 1 operation',
  };
}

function harness(config: Record<string, unknown>) {
  return createOrmTestCli({ commands, groups: BIN_GROUPS, orm: config });
}

function stepEvents(events: readonly EngineEvent[]): readonly EngineEvent[] {
  return events.filter((event) => event.kind === 'step-started' || event.kind === 'step-finished');
}

describe('db init', () => {
  it('warns, in the result, about a migration it applied whose contract snapshot it could not read', async () => {
    mocks.dbInit.mockImplementation(async (options: DbInitOptions) => {
      options.onUnrecordedSnapshot?.({
        spaceId: 'pgvector',
        dirName: '20260101T0000_init',
        path: join(projectDir, 'migrations', 'snapshots', DEST_HASH, 'contract.json'),
        reason: 'not JSON',
      });
      return ok(applySuccess());
    });

    const run = await harness(ormConfig()).run(['db', 'init', '--json'], { cwd: projectDir });

    expect(run.envelope).toMatchObject({
      diagnostics: [
        {
          code: 'MIGRATION.SNAPSHOT_UNRECORDED',
          severity: 'warn',
          summary: `Could not read the contract snapshot migrations/snapshots/${DEST_HASH}/contract.json, where the migration pgvector/20260101T0000_init ends`,
          why: 'not JSON. When db init applies that migration, the database records no contract for it, unless it already holds one for the same contract, for example from an earlier migration that reached it; without one, Prisma Studio and the Console cannot show the schema it leads to, nor what the next migration changes. Restoring the snapshot repairs only the file: it does not record the contract for a migration already applied.',
        },
      ],
    });
  });

  it('settles as a completed envelope carrying the migration document', async () => {
    const run = await harness(ormConfig()).run(['db', 'init', '--json'], {
      cwd: projectDir,
    });

    expect(run.exitCode).toBe(0);
    expect(resultMatchingOutputSchema('db init', run.envelope)).toMatchObject({
      mode: 'apply',
      target: { familyId: 'sql', id: 'postgres' },
      to: DEST_HASH,
      execution: { operationsPlanned: 2, operationsExecuted: 2 },
      signature: { storageHash: SIGNATURE_HASH },
      advancedRef: { name: 'db', hash: SIGNATURE_HASH },
    });
    expect(run.presented?.data).not.toHaveProperty('appliedStatements');
  });

  it('reports the control API`s spans as step events rather than printing them', async () => {
    mocks.dbInit.mockImplementation(
      (options: { onProgress?: (event: Record<string, unknown>) => void }) => {
        options.onProgress?.({
          action: 'dbInit',
          kind: 'spanStart',
          spanId: 'plan',
          label: 'Planning operations',
        });
        options.onProgress?.({
          action: 'dbInit',
          kind: 'spanEnd',
          spanId: 'plan',
          outcome: 'ok',
        });
        return Promise.resolve(ok(applySuccess()));
      },
    );

    const run = await harness(ormConfig()).run(['db', 'init', '--json'], {
      cwd: projectDir,
    });

    expect(stepEvents(run.events)).toEqual([
      { kind: 'step-started', step: 'Planning operations', id: 'plan' },
      { kind: 'step-finished', step: 'Planning operations', id: 'plan', outcome: 'ok' },
    ]);
  });

  it('lays the applied operations out as a tree the engine draws', async () => {
    const run = await harness(ormConfig()).run(['db', 'init'], {
      cwd: projectDir,
      isTty: { stdout: true },
    });
    const blocks = run.presented?.presentation.human ?? [];

    expect(blocks[0]).toEqual({
      kind: 'fields',
      rail: true,
      rows: [
        { label: 'contract', value: 'contract.json' },
        { label: 'database', value: 'postgres://****:****@localhost:5432/appdb' },
      ],
    });
    expect(blocks[1]).toEqual({
      kind: 'summary',
      status: 'ok',
      text: 'Applied 2 operation(s) across 1 contract space',
    });
    expect(blocks[2]).toEqual({
      kind: 'tree',
      roots: [
        {
          label: [{ text: 'App space', tone: 'identifier' }],
          children: [
            { label: 'create relation user' },
            { label: 'drop relation legacy', status: 'warn' },
            {
              label: [
                { text: 'signed with contract ', tone: 'muted' },
                { text: SIGNATURE_HASH, tone: 'identifier' },
              ],
            },
          ],
        },
      ],
    });
    expect(blocks[3]).toEqual({
      kind: 'summary',
      status: 'warn',
      text: 'This migration contains destructive operations that may cause data loss.',
    });
  });

  it('renders the applied tree with the engine`s own connectors', async () => {
    const run = await harness(ormConfig()).run(['db', 'init'], {
      cwd: projectDir,
      isTty: { stdout: true, stderr: true },
    });
    const rendered = stripAnsi(run.stderr);

    expect(rendered).toContain('App space');
    expect(rendered).toMatch(/├─ create relation user/);
    expect(rendered).toMatch(new RegExp(`└─ .*signed with contract ${SIGNATURE_HASH}`));
    expect(run.stdout).toBe('');
  });

  it('names the follow-up as a typed action instead of trailing prose', async () => {
    const run = await harness(ormConfig()).run(['db', 'init'], {
      cwd: projectDir,
      isTty: { stdout: true },
    });

    expect(run.presented?.presentation.next).toEqual([
      {
        kind: 'run-command',
        label: 'Confirm the space is up to date',
        command: 'prisma-test migration status',
      },
    ]);
  });

  describe('--dry-run', () => {
    beforeEach(() => {
      mocks.dbInit.mockResolvedValue(ok(planSuccess()));
    });

    it('plans without applying and says so', async () => {
      const run = await harness(ormConfig()).run(['db', 'init', '--dry-run'], {
        cwd: projectDir,
        isTty: { stdout: true },
      });
      const blocks = run.presented?.presentation.human ?? [];

      expect(mocks.dbInit).toHaveBeenCalledWith(expect.objectContaining({ mode: 'plan' }));
      expect(blocks[1]).toEqual({
        kind: 'summary',
        status: 'ok',
        text: 'Planned 1 operation(s) across 1 contract space',
      });
      expect(blocks.at(-1)).toEqual({
        kind: 'summary',
        status: 'info',
        tone: 'muted',
        text: 'This is a dry run. No changes were applied.',
      });
    });

    it('shows the destination hash and the statement preview', async () => {
      const run = await harness(ormConfig()).run(['db', 'init', '--dry-run'], {
        cwd: projectDir,
        isTty: { stdout: true },
      });
      const blocks = run.presented?.presentation.human ?? [];

      expect(blocks).toContainEqual({
        kind: 'fields',
        rows: [{ label: 'destination', value: [{ text: DEST_HASH, tone: 'identifier' }] }],
      });
      expect(blocks).toContainEqual({
        kind: 'drawing',
        lines: ['CREATE TABLE "user" (id int);'],
      });
    });

    it('offers the apply as the next action', async () => {
      const run = await harness(ormConfig()).run(['db', 'init', '--dry-run'], {
        cwd: projectDir,
        isTty: { stdout: true },
      });

      expect(run.presented?.presentation.next).toEqual([
        {
          kind: 'run-command',
          label: 'Apply the planned operations',
          command: 'prisma-test db init',
        },
      ]);
    });

    it('marks the run as a dry run in the header', async () => {
      const run = await harness(ormConfig()).run(['db', 'init', '--dry-run'], {
        cwd: projectDir,
        isTty: { stdout: true },
      });

      expect(run.presented?.presentation.human[0]).toMatchObject({
        kind: 'fields',
        rail: true,
        rows: expect.arrayContaining([{ label: 'mode', value: 'dry run' }]),
      });
    });
  });

  describe('on a database signed with another contract', () => {
    const SIGNED = 'b'.repeat(64);
    const COPY_FIRST = {
      kind: 'user-choice',
      label:
        "Whatever you run next, don't let it drop anything whose data you still need. Copy that data first, to its new place or into a backup",
    };
    const run = (...flags: readonly string[]) =>
      harness(ormConfig()).run(['db', 'init', ...flags, '--json'], { cwd: projectDir });

    beforeEach(() => {
      mocks.readSignature.mockResolvedValue({ storageHash: SIGNED, profileHash: 'p' });
    });

    it('warns after a run, which goes on', async () => {
      const { exitCode, envelope } = await run();

      expect(exitCode).toBe(0);
      expect(envelope).toMatchObject({
        ok: true,
        diagnostics: [
          {
            code: 'CONTRACT.SIGNATURE_MISMATCH',
            severity: 'warn',
            summary:
              'This database was signed with another contract, and `db init` only adds what is missing',
            why: `If the stored name of a model or field has changed, \`db init\` created the new one without the data, which is still in the old one. For the next change of the contract, use \`prisma-test db update\` or a migration, not \`db init\`. The database was signed with contract ${SIGNED}. From Prisma 9 on, \`db init\` refuses such a database.`,
            nextActions: [COPY_FIRST],
            meta: { expected: SIGNATURE_HASH, actual: SIGNED },
          },
        ],
      });
    });

    it('warns in a dry run, which then offers no command', async () => {
      mocks.dbInit.mockResolvedValue(ok(planSuccess()));

      const { exitCode, envelope, presented } = await run('--dry-run');

      expect(exitCode).toBe(0);
      expect(presented?.presentation.next).toEqual([]);
      expect(JSON.stringify(envelope)).not.toContain('run-command');
      expect(envelope).toMatchObject({
        diagnostics: [
          {
            code: 'CONTRACT.SIGNATURE_MISMATCH',
            severity: 'warn',
            summary:
              "This database is signed with another contract, and `db init` is only for a database's first contract",
            why: `\`db init\` only adds what is missing. If the stored name of a model or field has changed, it creates the new one without the data, which stays in the old one. If the database's contract is the newer one, deploy the newer application instead. Otherwise, use \`prisma-test db update\`, and look at its \`--dry-run\` first, or use a migration. The database is signed with contract ${SIGNED}. From Prisma 9 on, \`db init\` refuses such a database.`,
            nextActions: [COPY_FIRST],
            meta: { expected: SIGNATURE_HASH, actual: SIGNED },
          },
        ],
      });
    });

    it('names db update with the --db the run was given', async () => {
      const { envelope } = await run('--db', 'postgres://other/db');

      expect(JSON.stringify(envelope)).toContain('`prisma-test db update --db <url>`');
    });

    it('leaves a failed run to its error', async () => {
      mocks.dbInit.mockResolvedValue(
        notOk(
          dbInitPlanningFailedError(
            [{ ...WARNING, refusedOperationClass: 'destructive' }],
            PLAN_CONTEXT,
          ),
        ),
      );

      const { exitCode, envelope } = await run();

      expect(exitCode).toBe(2);
      expect(JSON.stringify(envelope)).not.toContain('SIGNATURE_MISMATCH');
    });
  });

  it.each([
    ['no signature', async () => null],
    [
      'the same contract with another profile hash',
      async () => ({ storageHash: SIGNATURE_HASH, profileHash: 'other' }),
    ],
    ['the empty contract', async () => ({ storageHash: EMPTY_CONTRACT_HASH })],
    ['a signature that cannot be read', async () => Promise.reject(new Error('behind'))],
  ])('does not warn with %s', async (_case, readSignature) => {
    mocks.readSignature.mockImplementation(readSignature);

    const run = await harness(ormConfig()).run(['db', 'init', '--json'], { cwd: projectDir });

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({ diagnostics: [] });
  });

  it('takes the connection from --db over the config', async () => {
    await harness(ormConfig()).run(['db', 'init', '--db', 'postgres://other/db', '--json'], {
      cwd: projectDir,
    });

    expect(mocks.connect).toHaveBeenCalledWith('postgres://other/db');
  });

  it.each([
    [['--no-advance-ref'], ['--no-advance-ref']],
    [
      ['--advance-ref', 'staging'],
      ['--advance-ref', 'staging'],
    ],
  ])(
    'passes the ref flags %j to the control API for the advice to repeat',
    async (given, repeated) => {
      await harness(ormConfig()).run(
        ['db', 'init', '--db', 'postgres://other/db', ...given, '--json'],
        {
          cwd: projectDir,
        },
      );

      expect(mocks.dbInit.mock.calls[0]?.[0].invocation).toMatchObject({
        dbGiven: true,
        rerunArgs: repeated,
      });
    },
  );

  it('errors when no connection is configured', async () => {
    const run = await harness(ormConfig({ db: undefined })).run(['db', 'init', '--json'], {
      cwd: projectDir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'CONFIG.DB_CONNECTION_REQUIRED' },
    });
  });

  it('errors when the target has no migration runner', async () => {
    const run = await harness(
      ormConfig({ target: { ...DESCRIPTOR, kind: 'target', id: 'postgres' } }),
    ).run(['db', 'init', '--json'], { cwd: projectDir });

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION.TARGET_UNSUPPORTED' },
    });
  });

  it('errors when the emitted contract is missing', async () => {
    const run = await harness(
      ormConfig({
        contract: {
          source: { format: 'typescript', inputs: [], load: async () => ({}) },
          output: join(projectDir, 'absent.json'),
          typesModule: '@acme/orm-db/contract-types',
        },
      }),
    ).run(['db', 'init', '--json'], { cwd: projectDir });

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'CLI.FILE_NOT_FOUND' },
    });
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it('maps a planning failure to its migration code', async () => {
    mocks.dbInit.mockResolvedValue(notOk(dbInitPlanningFailedError([], PLAN_CONTEXT)));

    const run = await harness(ormConfig()).run(['db', 'init', '--json'], {
      cwd: projectDir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION.PLANNING_FAILED' },
    });
  });

  it('says in --json that Prisma brought its own records up to date before the failure', async () => {
    mocks.dbInit.mockImplementation(
      async (options: {
        onPrismaContractSpaceApplied?: (applied: {
          outcome: 'applied';
          operationsExecuted: number;
        }) => void;
      }) => {
        options.onPrismaContractSpaceApplied?.({ outcome: 'applied', operationsExecuted: 1 });
        return notOk(dbInitPlanningFailedError([], PLAN_CONTEXT));
      },
    );

    const run = await harness(ormConfig()).run(['db', 'init', '--json'], { cwd: projectDir });

    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION.PLANNING_FAILED', meta: { prismaContractSpaceApplied: true } },
    });
  });

  it('points a planning failure the additive policy caused at db update', async () => {
    mocks.dbInit.mockResolvedValue(
      notOk(
        dbInitPlanningFailedError(
          [
            {
              kind: 'MIGRATION.POLICY_VIOLATION',
              summary: 'destructive operation disallowed: Add validator on events',
              why: "Policy does not allow 'destructive' operations",
              refusedOperationClass: 'destructive',
            },
          ],
          PLAN_CONTEXT,
        ),
      ),
    );

    const run = await harness(ormConfig()).run(['db', 'init', '--json'], {
      cwd: projectDir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'MIGRATION.PLANNING_FAILED',
        why: 'destructive operation disallowed: Add validator on events',
        nextActions: [
          { kind: 'run-command', command: 'prisma-test db update --dry-run' },
          {
            kind: 'run-command',
            label:
              'If it drops nothing that has to stay, apply the change with db update, which asks what each operation that would lose data means',
            command: 'prisma-test db update',
          },
        ],
      },
    });
  });

  function refusedClass(refusedOperationClass: 'widening' | 'destructive' | 'data') {
    return {
      kind: 'MIGRATION.POLICY_VIOLATION',
      summary: `${refusedOperationClass} operation disallowed`,
      why: `Policy does not allow '${refusedOperationClass}' operations`,
      refusedOperationClass,
    };
  }

  function refusePlanning(...conflicts: ReturnType<typeof refusedClass>[]) {
    mocks.dbInit.mockResolvedValue(notOk(dbInitPlanningFailedError(conflicts, PLAN_CONTEXT)));
  }

  it('points a widening refusal at db update without mentioning confirmation', async () => {
    refusePlanning(refusedClass('widening'));

    const run = await harness(ormConfig()).run(['db', 'init', '--json'], { cwd: projectDir });

    expect(run.envelope).toMatchObject({
      error: {
        nextActions: [
          { command: 'prisma-test db update --dry-run' },
          {
            label: 'If it drops nothing that has to stay, apply the change with db update',
            command: 'prisma-test db update',
          },
        ],
      },
    });
  });

  it('points a data refusal at a planned migration, since db update does not apply data operations', async () => {
    refusePlanning(refusedClass('destructive'), refusedClass('data'));

    const run = await harness(ormConfig()).run(['db', 'init', '--json'], { cwd: projectDir });

    expect(run.envelope).toMatchObject({
      error: {
        nextActions: [
          {
            label: 'Plan a migration, since db update does not apply data operations',
            command: 'prisma-test migration plan --from @empty',
          },
        ],
      },
    });
  });

  describe('a contract default its data type refuses', () => {
    it('reports the planner`s CONTRACT.DEFAULT_INVALID, not an unexpected error', async () => {
      mocks.dbInit.mockRejectedValue(refusedDefault());

      const run = await harness(ormConfig()).run(['db', 'init', '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CONTRACT.DEFAULT_INVALID',
          summary: REFUSAL,
          meta: { reason: 'default-not-canonical', column: 'at' },
        },
      });
    });

    it('shows the refusal and the hint to re-emit', async () => {
      mocks.dbInit.mockRejectedValue(refusedDefault());

      const run = await harness(ormConfig()).run(['db', 'init'], {
        cwd: projectDir,
        isTty: { stdout: true, stderr: true },
      });
      const shown = stripAnsi(run.stderr);

      expect(shown).toContain('CONTRACT.DEFAULT_INVALID');
      expect(shown).toContain(REFUSAL);
      expect(shown).not.toContain('Unexpected error');
    });
  });

  function failWithPlannerWarning() {
    mocks.dbInit.mockImplementation(async (options: Parameters<ControlClient['dbInit']>[0]) => {
      options.onPlannerWarnings?.([WARNING]);
      return notOk(
        dbInitRunnerFailureError(
          migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', 'runner failed'),
          {},
          { cwd: projectDir, configPath: undefined, dbGiven: false },
        ),
      );
    });
  }

  function succeedWithPlannerWarning() {
    mocks.dbInit.mockImplementation(async (options: Parameters<ControlClient['dbInit']>[0]) => {
      options.onPlannerWarnings?.([WARNING]);
      return ok(applySuccess());
    });
  }

  it('shows the planner`s warnings when the apply succeeds', async () => {
    succeedWithPlannerWarning();

    const run = await harness(ormConfig()).run(['db', 'init'], {
      cwd: projectDir,
      isTty: { stdout: true, stderr: true },
    });

    expect(run.exitCode).toBe(0);
    expect(stripAnsi(run.stderr)).toContain(WARNING.summary);
  });

  it('reports the planner`s warnings of a successful apply as warn diagnostics, with their data in meta', async () => {
    succeedWithPlannerWarning();

    const run = await harness(ormConfig()).run(['db', 'init', '--json'], { cwd: projectDir });
    const envelope = stdoutEnvelope(run.stdout);

    expect(envelope).toMatchObject({
      ok: true,
      diagnostics: [
        {
          code: WARNING.kind,
          severity: 'warn',
          summary: WARNING.summary,
          meta: {},
        },
      ],
    });
    expect(envelope.ok ? envelope.result : undefined).not.toHaveProperty('plannerWarnings');
  });

  it('shows the planner`s warnings when the apply fails', async () => {
    failWithPlannerWarning();

    const run = await harness(ormConfig()).run(['db', 'init'], {
      cwd: projectDir,
      isTty: { stdout: true, stderr: true },
    });

    expect(stripAnsi(run.stderr)).toContain(WARNING.summary);
  });

  it('prints one errored envelope under --json when an apply with planner warnings fails', async () => {
    failWithPlannerWarning();

    const run = await harness(ormConfig()).run(['db', 'init', '--json'], { cwd: projectDir });
    const envelope = stdoutEnvelope(run.stdout);

    expect({ exitCode: run.exitCode, envelope }).toMatchObject({
      exitCode: 2,
      envelope: { ok: false, exitCode: 2 },
    });
  });

  it('carries the planner`s warnings of a failed apply in the --json error envelope', async () => {
    failWithPlannerWarning();

    const run = await harness(ormConfig()).run(['db', 'init', '--json'], { cwd: projectDir });

    expect(stdoutEnvelope(run.stdout)).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION.EXECUTION_FAILED' },
      diagnostics: [{ code: WARNING.kind, summary: WARNING.summary }],
    });
  });

  it('reports a runner failure with the runner code and meta, and the advice', async () => {
    const runnerFailure = migrationRunnerFailure(
      'MIGRATION.SCHEMA_VERIFY_FAILED',
      'Database schema does not satisfy contract',
      {
        why: schemaCheckWhy([MISSING_COLUMN]),
        meta: { schemaIssues: [MISSING_COLUMN], failingSpace: 'app' },
      },
    );
    mocks.dbInit.mockResolvedValue(
      notOk(
        dbInitRunnerFailureError(runnerFailure, runnerFailureFacts(runnerFailure, []), {
          cwd: projectDir,
          configPath: undefined,
          dbGiven: false,
        }),
      ),
    );

    const run = await harness(ormConfig()).run(['db', 'init', '--json'], { cwd: projectDir });

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'MIGRATION.SCHEMA_VERIFY_FAILED',
        summary: 'Database schema does not satisfy contract',
        why: 'The schema check after apply found: missing: public/event/id.',
        nextActions: [
          {
            kind: 'edit-file',
            label:
              'Change the contract source to resolve the issues listed, re-run `prisma-test contract emit`, then re-run `prisma-test db init`',
          },
        ],
        meta: { schemaIssues: [{ path: ['public', 'event', 'id'] }], failingSpace: 'app' },
      },
    });
    expect(stdoutErrorMeta(run.stdout)).toEqual(JSON.parse(JSON.stringify(runnerFailure.meta)));
    expect(mocks.dbInit).toHaveBeenCalledWith(
      expect.objectContaining({
        invocation: {
          cwd: projectDir,
          configPath: undefined,
          dbGiven: false,
          configLacksConnection: false,
          rerunArgs: [],
        },
      }),
    );
  });

  describe('a close that fails on the way out', () => {
    it('reports the connection failure rather than the failure to hang up', async () => {
      mocks.connect.mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1:5432'));
      mocks.close.mockRejectedValue(new Error('close on an unconnected client'));

      const run = await harness(ormConfig()).run(['db', 'init', '--json'], {
        cwd: projectDir,
      });
      const settled = JSON.stringify(run.envelope);

      expect(run.exitCode).toBe(2);
      expect(settled).toContain('ECONNREFUSED 127.0.0.1:5432');
      expect(settled).not.toContain('close on an unconnected client');
    });

    it('does not turn a successful apply into a failure', async () => {
      mocks.close.mockRejectedValue(new Error('close failed'));

      const run = await harness(ormConfig()).run(['db', 'init', '--json'], {
        cwd: projectDir,
      });

      expect(run.exitCode).toBe(0);
      expect(run.envelope).toMatchObject({ ok: true });
    });
  });

  describe('ref advancement', () => {
    it('renders the snapshot types from the contract before touching the database', async () => {
      const run = await harness(ormConfig()).run(['db', 'init', '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(0);
      expect(mocks.renderContractDts).toHaveBeenCalledWith({
        contract: { formatVersion: 1, storage: { storageHash: SIGNATURE_HASH } },
        typesModule: '@acme/orm-db/contract-types',
      });
      expect(mocks.renderContractDts.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.connect.mock.invocationCallOrder[0]!,
      );
      const storeDir = contractSnapshotDir(join(projectDir, 'migrations'), SIGNATURE_HASH);
      expect(await readFile(join(storeDir, 'contract.d.ts'), 'utf-8')).toBe(SNAPSHOT_CONTRACT_DTS);
    });

    it('refuses before connecting when the contract types cannot be rendered', async () => {
      mocks.renderContractDts.mockResolvedValue(
        notOk({
          code: 'RENDER_FAILED',
          summary: 'Failed to render contract types',
          why: 'relation author must declare nullability',
        }),
      );

      const run = await harness(ormConfig()).run(['db', 'init', '--json'], { cwd: projectDir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'CONTRACT.TYPES_RENDER_FAILED' },
      });
      expect(JSON.stringify(run.envelope)).toContain('relation author must declare nullability');
      expect(mocks.connect).not.toHaveBeenCalled();
      expect(mocks.dbInit).not.toHaveBeenCalled();
      expect(existsSync(join(projectDir, 'migrations'))).toBe(false);
    });

    it('does not render when --db leaves the ref alone', async () => {
      const run = await harness(ormConfig()).run(
        [...['db', 'init', '--json'], '--db', 'postgres://user:secret@localhost:5432/other'],
        { cwd: projectDir },
      );

      expect(run.exitCode).toBe(0);
      expect(mocks.renderContractDts).not.toHaveBeenCalled();
      expect(run.presented?.data).toBeDefined();
      expect(run.presented?.data).not.toHaveProperty('advancedRef');
    });
  });
});
