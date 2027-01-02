import { mkdir, rm, writeFile } from 'node:fs/promises';
import type {
  SchemaDiffIssue,
  VerifyDatabaseResult,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import { blindCast } from '@internal/utils/casts';
import { notOk, ok } from '@internal/utils/result';
import type { MountedTree, PresentedResult } from '@prisma/cli-engine';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ControlClient } from '../../src/control-api/types';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { createDbVerifyCommand } from '../../src/orm/db/verify';
import { CliStructuredError } from '../../src/utils/cli-errors';
import { erroredEnvelope } from '../helpers/envelope';
import { createOrmTestCli } from '../helpers/orm-test-cli';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import { createTestProjectDir } from '../utils/test-project-dir';
import {
  refusedConnection,
  refusedWithDiagnostics,
  reportedDiagnostics,
  reportedRefusedConnection,
} from './unreachable-database';

const HASH_A = `4cb4256${'0'.repeat(57)}`;
const HASH_B = `9d0f118${'2'.repeat(57)}`;
const CONNECTION = 'postgres://user:secret@localhost:5432/appdb';
const MASKED_CONNECTION = 'postgres://****:****@localhost:5432/appdb';

const mocks = {
  connect: vi.fn(),
  close: vi.fn(),
  verify: vi.fn(),
  dbVerify: vi.fn(),
};

/**
 * The command is mounted over a fake control client instead of the module
 * being mocked: `createDbVerifyCommand` takes the client factory as its seam.
 */
const commands: MountedTree = {
  ...BIN_COMMANDS,
  'db verify': createDbVerifyCommand(() =>
    blindCast<ControlClient, 'the fake implements only what db verify touches'>({
      connect: mocks.connect,
      verify: mocks.verify,
      dbVerify: mocks.dbVerify,
      close: mocks.close,
    }),
  ),
};
const groups = BIN_GROUPS;

const dirs: string[] = [];

async function projectDir(options: { readonly contract?: boolean } = {}): Promise<string> {
  const dir = createTestProjectDir('orm-db-verify');
  dirs.push(dir);
  if (options.contract !== false) {
    await mkdir(join(dir, 'output'), { recursive: true });
    await writeFile(
      join(dir, 'output', 'contract.json'),
      JSON.stringify({ formatVersion: 1, storage: { storageHash: HASH_A }, target: 'postgres' }),
      'utf-8',
    );
  }
  return dir;
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const DESCRIPTOR = { familyId: 'sql', targetId: 'postgres', version: '1.0.0', create: () => ({}) };

function ormConfig(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    family: {
      kind: 'family',
      id: 'sql',
      familyId: 'sql',
      version: '1.0.0',
      emission: {},
      create: () => ({ deserializeContract: (json: unknown) => json }),
    },
    target: { ...DESCRIPTOR, kind: 'target', id: 'postgres', migrations: {} },
    adapter: { ...DESCRIPTOR, kind: 'adapter', id: 'pg' },
    driver: { ...DESCRIPTOR, kind: 'driver', id: 'pg-driver' },
    db: { connection: CONNECTION },
    contract: {
      source: { format: 'typescript', inputs: [], load: async () => ({}) },
      output: 'output/contract.json',
    },
    ...overrides,
  };
}

function harness(config: Record<string, unknown>) {
  return createOrmTestCli({ commands, groups, orm: config });
}

function verified(overrides: Partial<VerifyDatabaseResult> = {}): VerifyDatabaseResult {
  return {
    ok: true,
    summary: "The database's contract signature matches the contract",
    contract: { storageHash: HASH_A },
    signature: { storageHash: HASH_A },
    target: { expected: 'postgres', actual: 'postgres' },
    timings: { total: 1 },
    ...overrides,
  };
}

const MISSING_COLUMN = blindCast<
  SchemaDiffIssue,
  'The renderer reads the path and which side is present'
>({ path: ['public', 'users', 'email'], expected: { id: 'email', nodeKind: 'column' } });

function schemaResult(
  overrides: Partial<VerifyDatabaseSchemaResult> = {},
): VerifyDatabaseSchemaResult {
  return {
    ok: true,
    summary: 'Database schema satisfies contract',
    contract: { storageHash: HASH_A },
    target: { expected: 'postgres' },
    schema: { issues: [] },
    meta: { strict: false },
    timings: { total: 1 },
    ...overrides,
  };
}

function aggregateOk(inputs: {
  readonly perSpace?: ReadonlyArray<readonly [string, VerifyDatabaseSchemaResult]>;
  readonly unclaimed?: readonly string[];
  readonly signatureDrift?: CliStructuredError;
  readonly leftoverSignatures?: readonly { readonly space: string; readonly storageHash: string }[];
}) {
  return ok({
    leftoverSignatures: inputs.leftoverSignatures ?? [],
    schemaResults: new Map(inputs.perSpace ?? [['app', schemaResult()]]),
    unclaimed: inputs.unclaimed ?? [],
    spaceOrder: ['app'],
    appSpaceId: 'app',
    signatureDrift: inputs.signatureDrift ?? null,
  });
}

beforeEach(() => {
  mocks.connect.mockReset().mockResolvedValue(undefined);
  mocks.close.mockReset().mockResolvedValue(undefined);
  mocks.verify.mockReset().mockResolvedValue(verified());
  mocks.dbVerify.mockReset().mockResolvedValue(aggregateOk({}));
});

function diagnosticsOf(run: {
  readonly presented: PresentedResult<unknown> | undefined;
}): readonly Diagnostic[] {
  return run.presented?.diagnostics ?? [];
}

describe('db verify', () => {
  describe('the database matches the contract', () => {
    it('completes at exit 0 with no diagnostics', async () => {
      const dir = await projectDir();

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.exitCode).toBe(0);
      expect(diagnosticsOf(run)).toEqual([]);
      expect(resultMatchingOutputSchema('db verify', run.envelope)).toEqual({
        mode: 'full',
        outcome: 'match',
        contract: expect.objectContaining({ storageHash: HASH_A }),
        target: { familyId: 'sql', id: 'postgres' },
        signature: expect.objectContaining({ storageHash: HASH_A }),
        schemaVerification: 'performed',
        strict: false,
        spaces: [{ spaceId: 'app', issues: [], warnings: [] }],
        unclaimed: [],
      });
    });

    it('heads the human output with the contract, the mode and the masked database', async () => {
      const dir = await projectDir();

      const run = await harness(ormConfig()).run(['db', 'verify'], {
        cwd: dir,
        isTty: { stdout: true },
      });

      expect(run.presented?.presentation.human[0]).toEqual({
        kind: 'fields',
        rail: true,
        rows: [
          { label: 'contract', value: 'output/contract.json' },
          { label: 'mode', value: 'full (signature + schema, tolerant)' },
          { label: 'database', value: MASKED_CONNECTION },
        ],
      });
      expect(run.presented?.presentation.human[1]).toEqual({
        kind: 'summary',
        status: 'ok',
        text: "The database's contract signature and schema match the contract",
      });
      expect(run.presented?.presentation.stdout).toEqual([]);
      expect(run.stdout).toBe('');
    });

    it('says the schema check was skipped under --signature-only', async () => {
      const dir = await projectDir();

      const run = await harness(ormConfig()).run(['db', 'verify', '--signature-only', '--json'], {
        cwd: dir,
      });

      expect(run.exitCode).toBe(0);
      expect(resultMatchingOutputSchema('db verify', run.envelope)).toMatchObject({
        mode: 'signature-only',
        outcome: 'match',
        schemaVerification: 'skipped',
      });
      expect(run.presented?.data).not.toHaveProperty('unclaimed');
      expect(run.presented?.data).not.toHaveProperty('spaces');
    });

    it('takes the connection from --db over the config', async () => {
      const dir = await projectDir();

      await harness(ormConfig()).run(['db', 'verify', '--db', 'postgres://other/db', '--json'], {
        cwd: dir,
      });

      expect(mocks.verify).toHaveBeenCalledWith(
        expect.objectContaining({ connection: 'postgres://other/db' }),
      );
    });

    it('hands the driver a connection object from the config as it is', async () => {
      const dir = await projectDir();
      const connection = { url: 'postgres://app@db/app', password: async () => 'token' };

      await harness(ormConfig({ db: { connection } })).run(['db', 'verify', '--json'], {
        cwd: dir,
      });

      expect(mocks.verify).toHaveBeenCalledWith(expect.objectContaining({ connection }));
    });
  });

  describe('signature findings', () => {
    it('completes at exit 4 carrying the missing-signature code at error severity', async () => {
      const dir = await projectDir();
      mocks.verify.mockResolvedValue(
        verified({ ok: false, code: 'CONTRACT.SIGNATURE_MISSING', summary: 'No signature found' }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.exitCode).toBe(4);
      expect(
        diagnosticsOf(run).map((entry) => ({ code: entry.code, severity: entry.severity })),
      ).toEqual([{ code: 'CONTRACT.SIGNATURE_MISSING', severity: 'error' }]);
      expect(run.envelope).toMatchObject({ ok: true, exitCode: 4 });
    });

    it('reports a hash mismatch under its own code', async () => {
      const dir = await projectDir();
      mocks.verify.mockResolvedValue(
        verified({
          ok: false,
          code: 'CONTRACT.SIGNATURE_MISMATCH',
          summary: 'Signature does not match',
          signature: { storageHash: HASH_B },
        }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.exitCode).toBe(4);
      expect(diagnosticsOf(run).map((entry) => entry.code)).toEqual([
        'CONTRACT.SIGNATURE_MISMATCH',
      ]);
    });

    it('advises signing, not migrating, when only the profile hash differs', async () => {
      const dir = await projectDir();
      mocks.verify.mockResolvedValue(
        verified({
          ok: false,
          code: 'CONTRACT.SIGNATURE_MISMATCH',
          summary: 'Signature does not match',
          contract: { storageHash: HASH_A, profileHash: HASH_A },
          signature: { storageHash: HASH_A, profileHash: HASH_B },
        }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });
      const [finding] = diagnosticsOf(run);

      expect(run.exitCode).toBe(4);
      expect({
        code: finding?.code,
        why: finding?.why,
        nextActions: finding?.nextActions,
      }).toEqual({
        code: 'CONTRACT.SIGNATURE_MISMATCH',
        why: "Contract profileHash does not match the database's contract signature. The database matches the contract's storage, but it was signed for another list of capabilities.",
        nextActions: [
          {
            kind: 'run-command',
            label:
              "Sign the database, which first checks that it provides the contract's capabilities and then records the contract's profile hash in its signature",
            command: 'prisma-test db sign',
          },
        ],
      });
    });

    it('names the database in the db sign it advises when the run was given --db', async () => {
      const dir = await projectDir();
      mocks.verify.mockResolvedValue(
        verified({
          ok: false,
          code: 'CONTRACT.SIGNATURE_MISMATCH',
          summary: 'Signature does not match',
          contract: { storageHash: HASH_A, profileHash: HASH_A },
          signature: { storageHash: HASH_A, profileHash: HASH_B },
        }),
      );

      const run = await harness(ormConfig()).run(
        ['db', 'verify', '--db', 'postgres://other/db', '--json'],
        { cwd: dir },
      );

      expect(diagnosticsOf(run)[0]?.nextActions).toEqual([
        expect.objectContaining({ command: 'prisma-test db sign --db <url>' }),
      ]);
    });

    it('passes the aggregate verifier the run, so its signature advice repeats --db', async () => {
      const dir = await projectDir();

      await harness(ormConfig()).run(['db', 'verify', '--db', 'postgres://other/db', '--json'], {
        cwd: dir,
      });

      expect(mocks.dbVerify).toHaveBeenCalledWith(
        expect.objectContaining({ invocation: expect.objectContaining({ dbGiven: true }) }),
      );
    });

    it('gives each way forward with the condition it needs, as a choice, when the storage hash differs', async () => {
      const dir = await projectDir();
      mocks.verify.mockResolvedValue(
        verified({
          ok: false,
          code: 'CONTRACT.SIGNATURE_MISMATCH',
          summary: 'Signature does not match',
          signature: { storageHash: HASH_B },
        }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(diagnosticsOf(run)[0]).toMatchObject({
        summary: 'The database is signed with a different contract',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              "If migrations on disk lead from the database's contract to this one and the database's change policy permits migrate, apply them with `prisma-test db migrate`; `prisma-test migration status` shows whether they do.",
          },
          {
            kind: 'user-choice',
            label:
              "If this contract is the one the database should be at, no migration leads to it, and the database's change policy permits reconcile, change the database to it with `prisma-test db update`.",
          },
          {
            kind: 'user-choice',
            label:
              'If this contract is older than the one the database is signed with, deploy the application with the newer contract instead of changing the database.',
          },
        ],
        meta: { actual: HASH_B },
      });
    });

    it('reports a target mismatch under its own code', async () => {
      const dir = await projectDir();
      mocks.verify.mockResolvedValue(
        verified({
          ok: false,
          code: 'CONTRACT.TARGET_MISMATCH',
          summary: 'Target does not match',
          target: { expected: 'postgres', actual: 'mysql' },
        }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.exitCode).toBe(4);
      expect(diagnosticsOf(run).map((entry) => entry.code)).toEqual(['CONTRACT.TARGET_MISMATCH']);
    });

    it('reports the verdict as a completed document rather than an error envelope', async () => {
      const dir = await projectDir();
      mocks.verify.mockResolvedValue(
        verified({ ok: false, code: 'CONTRACT.SIGNATURE_MISSING', summary: 'No signature found' }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(resultMatchingOutputSchema('db verify', run.envelope)).toMatchObject({
        mode: 'full',
        outcome: 'signature-mismatch',
        contract: { storageHash: HASH_A },
      });
      expect(run.envelope?.ok).toBe(true);
    });

    it('says the schema check was skipped, because the signature verdict returned first', async () => {
      const dir = await projectDir();
      mocks.verify.mockResolvedValue(
        verified({ ok: false, code: 'CONTRACT.SIGNATURE_MISSING', summary: 'No signature found' }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.presented?.data).toMatchObject({ schemaVerification: 'skipped' });
    });

    it('omits unclaimed rather than reporting an empty list nothing looked for', async () => {
      const dir = await projectDir();
      mocks.verify.mockResolvedValue(
        verified({ ok: false, code: 'CONTRACT.SIGNATURE_MISSING', summary: 'No signature found' }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.presented?.data).not.toHaveProperty('unclaimed');
    });

    it('does not run the aggregate verifier once the signature check has failed', async () => {
      const dir = await projectDir();
      mocks.verify.mockResolvedValue(
        verified({ ok: false, code: 'CONTRACT.SIGNATURE_MISSING', summary: 'No signature found' }),
      );

      await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(mocks.dbVerify).not.toHaveBeenCalled();
    });

    it('gives the finding typed next actions and no fix prose', async () => {
      const dir = await projectDir();
      mocks.verify.mockResolvedValue(
        verified({ ok: false, code: 'CONTRACT.SIGNATURE_MISSING', summary: 'No signature found' }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });
      const [finding] = diagnosticsOf(run);

      expect(finding?.nextActions.length).toBeGreaterThan(0);
      expect(finding).not.toHaveProperty('fix');
    });
  });

  describe('aggregate signature drift', () => {
    const DRIFT = new CliStructuredError(
      'MIGRATION.CONTRACT_SPACE_VIOLATION',
      'Contract-space verifier found a violation',
      {
        why: 'The on-disk `migrations/` directory, the `extensions` declaration, and the contract signature rows in the database are not in agreement.\n- [hashMismatch] audit: Apply on-disk migrations under `migrations/audit/` to advance the contract signature, or remove the conflicting signature row.',
        meta: { violations: [{ kind: 'hashMismatch', spaceId: 'audit' }] },
      },
    );

    it('completes at exit 4 carrying the violation as an error diagnostic', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ signatureDrift: DRIFT }));

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.exitCode).toBe(4);
      expect(run.envelope).toMatchObject({ ok: true, exitCode: 4 });
      expect(
        diagnosticsOf(run).map((entry) => ({
          code: entry.code,
          severity: entry.severity,
          summary: entry.summary,
        })),
      ).toEqual([
        {
          code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
          severity: 'error',
          summary: 'Contract-space verifier found a violation',
        },
      ]);
      expect(resultMatchingOutputSchema('db verify', run.envelope)).toMatchObject({
        mode: 'full',
        outcome: 'signature-mismatch',
        schemaVerification: 'performed',
        strict: false,
        spaces: [{ spaceId: 'app', issues: [], warnings: [] }],
        unclaimed: [],
      });
    });

    it('settles --signature-only drift at exit 4 too', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ signatureDrift: DRIFT }));

      const run = await harness(ormConfig()).run(['db', 'verify', '--signature-only', '--json'], {
        cwd: dir,
      });

      expect(run.exitCode).toBe(4);
      expect(diagnosticsOf(run).map((entry) => entry.code)).toEqual([
        'MIGRATION.CONTRACT_SPACE_VIOLATION',
      ]);
      expect(run.presented?.data).toMatchObject({
        mode: 'signature-only',
        outcome: 'signature-mismatch',
        schemaVerification: 'skipped',
      });
      expect(run.presented?.data).not.toHaveProperty('spaces');
      expect(run.presented?.data).not.toHaveProperty('unclaimed');
    });

    it('carries the schema drift diagnostics alongside the violation in full mode', async () => {
      const dir = await projectDir();
      const drifted = schemaResult({
        ok: false,
        code: 'CONTRACT.SCHEMA_VERIFICATION_FAILED',
        summary: 'Database schema does not satisfy contract',
        schema: { issues: [MISSING_COLUMN] },
      });
      mocks.dbVerify.mockResolvedValue(
        aggregateOk({ perSpace: [['app', drifted]], signatureDrift: DRIFT }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.exitCode).toBe(4);
      expect(diagnosticsOf(run).map((entry) => entry.code)).toEqual([
        'MIGRATION.CONTRACT_SPACE_VIOLATION',
        'CONTRACT.SCHEMA_VERIFICATION_FAILED',
      ]);
      expect(run.presented?.data).toMatchObject({
        outcome: 'signature-mismatch',
        schemaVerification: 'performed',
        spaces: [{ spaceId: 'app', issues: [MISSING_COLUMN] }],
      });
    });
  });

  describe('signatures of spaces the project no longer has', () => {
    const leftoverSignatures = [{ space: 'pgvector', storageHash: 'h' }];
    const DRIFT = new CliStructuredError(
      'MIGRATION.CONTRACT_SPACE_VIOLATION',
      'Contract-space verifier found a violation',
      { meta: { violations: [{ kind: 'hashMismatch', spaceId: 'audit' }] } },
    );
    const DRIFTED = schemaResult({
      ok: false,
      code: 'CONTRACT.SCHEMA_VERIFICATION_FAILED',
      summary: 'Database schema does not satisfy contract',
      schema: { issues: [MISSING_COLUMN] },
    });

    it.each([
      ['passes', {}, 0],
      ['fails on schema drift', { perSpace: [['app', DRIFTED]] as const }, 4],
      ['fails on a signature violation', { signatureDrift: DRIFT }, 4],
    ] as const)(
      'names them in --json and to a person when it %s',
      async (_case, inputs, exitCode) => {
        const dir = await projectDir();
        mocks.dbVerify.mockResolvedValue(aggregateOk({ ...inputs, leftoverSignatures }));

        const json = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });
        const human = await harness(ormConfig()).run(['db', 'verify'], {
          cwd: dir,
          isTty: { stdout: true, stderr: true },
        });
        const shown = stripAnsi(`${human.stderr}\n${human.stdout}`).replace(/\s+/g, ' ');

        expect({
          exitCode: json.exitCode,
          leftover: Reflect.get(Object(json.presented?.data), 'leftoverSignatures'),
          named: shown.includes('signature of extension "pgvector"'),
          removedBy: shown.includes('To remove it now, run `prisma-test db sign`'),
        }).toEqual({
          exitCode,
          leftover: [{ spaceId: 'pgvector', storageHash: 'h' }],
          named: true,
          removedBy: true,
        });
      },
    );
  });

  describe('schema drift', () => {
    const DRIFTED = schemaResult({
      ok: false,
      code: 'CONTRACT.SCHEMA_VERIFICATION_FAILED',
      summary: 'Database schema does not satisfy contract',
      schema: { issues: [MISSING_COLUMN] },
    });

    it('completes at exit 4 carrying the failing space under its own code', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ perSpace: [['app', DRIFTED]] }));

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.exitCode).toBe(4);
      expect(
        diagnosticsOf(run).map((entry) => ({
          code: entry.code,
          severity: entry.severity,
          meta: entry.meta,
        })),
      ).toEqual([
        {
          code: 'CONTRACT.SCHEMA_VERIFICATION_FAILED',
          severity: 'error',
          meta: { spaceId: 'app', schemaIssues: [MISSING_COLUMN] },
        },
      ]);
    });

    it('asks about what db update would delete in the application when only an extension fails', async () => {
      const dir = await projectDir();
      await writeFile(
        join(dir, 'output', 'contract.json'),
        JSON.stringify({
          formatVersion: 1,
          storage: {
            storageHash: HASH_A,
            namespaces: { main: { entries: { collection: { users: {} } } } },
          },
          target: 'postgres',
        }),
        'utf-8',
      );
      const condition: SchemaDiffIssue = {
        path: ['users', 'validator:$expr'],
        actual: {
          id: 'validator',
          nodeKind: 'validator',
          isEqualTo: () => false,
          children: () => [],
        },
      };
      mocks.dbVerify.mockResolvedValue(
        aggregateOk({
          perSpace: [
            ['app', schemaResult({ schema: { issues: [], warnings: { issues: [condition] } } })],
            ['pgvector', DRIFTED],
          ],
        }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      const [failure] = diagnosticsOf(run);
      expect(failure?.meta).toMatchObject({ spaceId: 'pgvector' });
      expect(failure?.why).toContain(
        "Beside the application's contract, the database also has, as a warning: extra: users/validator:$expr",
      );
      expect(failure?.nextActions?.slice(0, 2)).toEqual([
        {
          kind: 'user-choice',
          label:
            'Decide first whether what only the database has may be deleted, because db update deletes it',
        },
        {
          kind: 'run-command',
          label:
            'If it may be deleted, change the database to match the contract, then verify again',
          command: 'prisma-test db update',
        },
      ]);
    });

    it.each([
      ['an extension has more than its contract', 'pgvector', undefined, 'prisma-test db verify'],
      ['db update may not change the collection', 'app', 'tolerated', 'prisma-test db verify'],
      ['db update deletes it', 'app', 'managed', undefined],
    ])(
      'offers db update under --strict only where it changes something: %s',
      async (_case, space, control, first) => {
        const dir = await projectDir();
        const users = control === undefined ? {} : { control };
        await writeFile(
          join(dir, 'output', 'contract.json'),
          JSON.stringify({
            formatVersion: 1,
            storage: {
              storageHash: HASH_A,
              namespaces: { main: { entries: { collection: { users } } } },
            },
            target: 'postgres',
          }),
          'utf-8',
        );
        const condition: SchemaDiffIssue = {
          path: ['users', 'validator:$expr'],
          actual: {
            id: 'validator',
            nodeKind: 'validator',
            isEqualTo: () => false,
            children: () => [],
          },
        };
        const failed = schemaResult({
          ok: false,
          code: 'CONTRACT.SCHEMA_VERIFICATION_FAILED',
          summary: 'Database schema does not satisfy contract',
          schema: { issues: [condition] },
        });
        mocks.dbVerify.mockResolvedValue(
          aggregateOk({
            perSpace:
              space === 'app'
                ? [['app', failed]]
                : [
                    ['app', schemaResult({})],
                    [space, failed],
                  ],
          }),
        );

        const run = await harness(ormConfig()).run(['db', 'verify', '--strict', '--json'], {
          cwd: dir,
        });

        const actions = diagnosticsOf(run)[0]?.nextActions ?? [];
        const commands = actions.flatMap((action) =>
          action.kind === 'run-command' ? [action.command] : [],
        );
        expect(commands).toEqual([first ?? 'prisma-test db update']);
      },
    );

    it('offers to change the database, or the contract source', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ perSpace: [['app', DRIFTED]] }));

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(diagnosticsOf(run)[0]?.nextActions).toEqual([
        {
          kind: 'run-command',
          label: 'Change the database to match the contract, then verify again',
          command: 'prisma-test db update',
        },
        {
          kind: 'user-choice',
          label:
            'Or change the contract source to describe the database as it is, re-run contract emit, then verify again',
        },
      ]);
    });

    describe('a database default the column codec cannot read', () => {
      const UNREADABLE =
        "The column codec pg/timestamptz-temporal@1 cannot read the default the database reports, 'infinity'::timestamp with time zone: the codec refused it.";
      const UNREAD = schemaResult({
        ok: false,
        code: 'CONTRACT.SCHEMA_VERIFICATION_FAILED',
        summary: 'Database schema does not satisfy contract',
        schema: {
          issues: [
            blindCast<
              SchemaDiffIssue,
              'The renderer reads the path, the sides and the explanation'
            >({
              path: ['public', 'event', 'at', 'default'],
              expected: { id: 'default', nodeKind: 'sql-column-default' },
              actual: { id: 'default', nodeKind: 'sql-column-default' },
              explanation: { text: UNREADABLE, cause: 'differs' },
            }),
          ],
        },
      });

      it('offers the actions for any drift', async () => {
        const dir = await projectDir();
        mocks.dbVerify.mockResolvedValue(aggregateOk({ perSpace: [['app', UNREAD]] }));

        const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

        expect(diagnosticsOf(run)[0]?.nextActions).toEqual([
          {
            kind: 'run-command',
            label: 'Change the database to match the contract, then verify again',
            command: 'prisma-test db update',
          },
          {
            kind: 'user-choice',
            label:
              'Or change the contract source to describe the database as it is, re-run contract emit, then verify again',
          },
        ]);
      });

      it('prints the codec message on the mismatched default', async () => {
        const dir = await projectDir();
        mocks.dbVerify.mockResolvedValue(aggregateOk({ perSpace: [['app', UNREAD]] }));

        const run = await harness(ormConfig()).run(['db', 'verify'], {
          cwd: dir,
          isTty: { stdout: true, stderr: true },
        });
        const shown = stripAnsi(`${run.stderr}\n${run.stdout}`);

        expect(shown).toContain(`mismatch: public/event/at/default. ${UNREADABLE}`);
      });
    });

    describe('something that the database is still working on', () => {
      const STILL_WORKING = schemaResult({
        ok: false,
        code: 'CONTRACT.SCHEMA_VERIFICATION_FAILED',
        summary: 'Database schema does not satisfy contract',
        schema: {
          issues: [
            blindCast<
              SchemaDiffIssue,
              'The renderer reads the path, the sides and the explanation'
            >({
              path: ['public', 'event', 'example'],
              expected: { id: 'example', nodeKind: 'example' },
              actual: { id: 'example', nodeKind: 'example' },
              explanation: { text: 'The database is still working on this.', cause: 'in-progress' },
            }),
          ],
        },
      });
      const wait = {
        kind: 'user-choice',
        label: 'Wait until the database has finished what is still in progress, then verify again',
      };

      it('names its cause in the result, and offers only to wait', async () => {
        const dir = await projectDir();
        mocks.dbVerify.mockResolvedValue(aggregateOk({ perSpace: [['app', STILL_WORKING]] }));

        const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

        expect(diagnosticsOf(run).map(({ nextActions }) => nextActions)).toEqual([[wait]]);
        expect(JSON.parse(run.stdout)).toMatchObject({
          result: { spaces: [{ issues: [{ explanation: { cause: 'in-progress' } }] }] },
        });
      });

      it('keeps the actions of each contract space apart', async () => {
        const dir = await projectDir();
        mocks.dbVerify.mockResolvedValue(
          aggregateOk({
            perSpace: [
              ['app', STILL_WORKING],
              ['audit', DRIFTED],
            ],
          }),
        );

        const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

        expect(
          diagnosticsOf(run).map(({ meta, nextActions }) => [
            meta?.['spaceId'],
            nextActions?.map(({ label }) => label),
          ]),
        ).toEqual([
          ['app', [wait.label]],
          [
            'audit',
            [
              'Change the database to match the contract, then verify again',
              'Or change the contract source to describe the database as it is, re-run contract emit, then verify again',
            ],
          ],
        ]);
      });
    });

    it('draws the drift as a tree the engine paints', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ perSpace: [['app', DRIFTED]] }));

      const run = await harness(ormConfig()).run(['db', 'verify'], {
        cwd: dir,
        isTty: { stdout: true },
      });

      expect(run.presented?.presentation.human[1]).toEqual({
        kind: 'tree',
        roots: [
          {
            label: 'Schema issues',
            status: 'error',
            children: [{ label: 'missing: public/users/email', status: 'error' }],
          },
        ],
      });
      expect(JSON.stringify(run.presented?.presentation.human)).not.toContain('\\u001b');
    });

    it('keeps the schema-verify document as the --json payload', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ perSpace: [['app', DRIFTED]] }));

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(resultMatchingOutputSchema('db verify', run.envelope)).toMatchObject({
        mode: 'full',
        outcome: 'schema-drift',
        schemaVerification: 'performed',
        spaces: [{ spaceId: 'app', issues: [MISSING_COLUMN] }],
        unclaimed: [],
      });
    });

    it('settles --schema-only drift the same way', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ perSpace: [['app', DRIFTED]] }));

      const run = await harness(ormConfig()).run(['db', 'verify', '--schema-only', '--json'], {
        cwd: dir,
      });

      expect(run.exitCode).toBe(4);
      expect(mocks.verify).not.toHaveBeenCalled();
      expect(mocks.dbVerify).toHaveBeenCalledWith(expect.objectContaining({ skipSignature: true }));
      expect(diagnosticsOf(run).map((entry) => entry.code)).toEqual([
        'CONTRACT.SCHEMA_VERIFICATION_FAILED',
      ]);
    });

    it('fails on unclaimed elements in strict mode, under the schema-verification code', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ unclaimed: ['public/audit_log'] }));

      const run = await harness(ormConfig()).run(['db', 'verify', '--strict', '--json'], {
        cwd: dir,
      });

      expect(run.exitCode).toBe(4);
      expect(diagnosticsOf(run).map(({ code, meta }) => ({ code, meta }))).toEqual([
        { code: 'CONTRACT.SCHEMA_VERIFICATION_FAILED', meta: { schemaIssues: [] } },
      ]);
    });

    it('carries unclaimed elements informationally on a passing lenient run', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ unclaimed: ['public/audit_log'] }));

      const run = await harness(ormConfig()).run(['db', 'verify'], {
        cwd: dir,
        isTty: { stdout: true },
      });

      expect(run.exitCode).toBe(0);
      expect(run.presented?.presentation.human.at(-1)).toEqual({
        kind: 'tree',
        roots: [
          {
            label: 'Unclaimed elements (declared by no contract)',
            status: 'warn',
            children: [{ label: 'public/audit_log', status: 'warn' }],
          },
        ],
      });
    });
  });

  describe('the database does not provide what the contract requires', () => {
    const OLDER =
      'This release of Prisma requires PostgreSQL 15 or later. This database runs PostgreSQL 14.10. Upgrade the database to PostgreSQL 15 or later.';
    const NOT_PROVIDED_ISSUE = blindCast<
      SchemaDiffIssue,
      'The renderer reads the path, which side is present and the explanation'
    >({
      path: ['requiredCapabilities'],
      expected: { id: 'requiredCapabilities', nodeKind: 'database-capabilities' },
      explanation: {
        text: OLDER,
        cause: 'database-capabilities-not-provided',
        notProvided: {
          database: 'PostgreSQL',
          findings: [
            { kind: 'older-than-supported', databaseVersion: '14.10', oldestSupported: 15 },
          ],
        },
      },
    });
    const NOT_PROVIDED = schemaResult({
      ok: false,
      code: 'CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED',
      summary: OLDER,
      schema: { issues: [NOT_PROVIDED_ISSUE] },
    });

    it('carries the text as the summary, with no drift advice', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ perSpace: [['app', NOT_PROVIDED]] }));

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.exitCode).toBe(4);
      expect(diagnosticsOf(run)).toEqual([
        {
          code: 'CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED',
          severity: 'error',
          summary: OLDER,
          nextActions: [],
          meta: { spaceId: 'app', schemaIssues: [NOT_PROVIDED_ISSUE] },
        },
      ]);
    });

    it('prints the text under its code, and no db update line', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ perSpace: [['app', NOT_PROVIDED]] }));

      const run = await harness(ormConfig()).run(['db', 'verify'], {
        cwd: dir,
        isTty: { stdout: true, stderr: true },
      });
      const shown = stripAnsi(`${run.stderr}\n${run.stdout}`);

      expect(shown).toContain(`✘ [CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED] ${OLDER}`);
      expect(shown).not.toContain('db update');
    });

    it('leads with the refusal, draws the drift, and offers no command that changes the database', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(
        aggregateOk({
          perSpace: [
            [
              'app',
              schemaResult({
                ...NOT_PROVIDED,
                schema: { issues: [NOT_PROVIDED_ISSUE, MISSING_COLUMN] },
              }),
            ],
          ],
        }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify'], {
        cwd: dir,
        isTty: { stdout: true },
      });

      expect(diagnosticsOf(run)).toEqual([
        {
          code: 'CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED',
          severity: 'error',
          summary: OLDER,
          why: '`db update`, `db init` and `db migrate` refuse this database until the database or the contract is changed as the `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` refusal for this space says. The live schema also differs: missing: public/users/email.',
          nextActions: [],
          meta: { spaceId: 'app', schemaIssues: [NOT_PROVIDED_ISSUE, MISSING_COLUMN] },
        },
      ]);
      expect(run.presented?.presentation.human[1]).toEqual({
        kind: 'tree',
        roots: [
          {
            label: 'Schema issues',
            status: 'error',
            children: [{ label: 'missing: public/users/email', status: 'error' }],
          },
        ],
      });
    });

    it('offers no drift advice for the drift of another space either, and says why', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(
        aggregateOk({
          perSpace: [
            ['app', NOT_PROVIDED],
            [
              'pgvector',
              schemaResult({
                ok: false,
                code: 'CONTRACT.SCHEMA_VERIFICATION_FAILED',
                summary: 'Database schema does not satisfy contract (1 failure)',
                schema: { issues: [MISSING_COLUMN] },
              }),
            ],
          ],
        }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(diagnosticsOf(run)).toEqual([
        {
          code: 'CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED',
          severity: 'error',
          summary: OLDER,
          nextActions: [],
          meta: { spaceId: 'app', schemaIssues: [NOT_PROVIDED_ISSUE] },
        },
        {
          code: 'CONTRACT.SCHEMA_VERIFICATION_FAILED',
          severity: 'error',
          summary: 'Database schema does not satisfy contract (1 failure)',
          why: '`db update`, `db init` and `db migrate` refuse this database until the database or the contract of space "app" is changed as the `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` refusal for that space says. The live schema differs: missing: public/users/email.',
          nextActions: [],
          meta: { spaceId: 'pgvector', schemaIssues: [MISSING_COLUMN] },
        },
      ]);
    });
  });

  describe('could not verify', () => {
    it('refuses --signature-only with --schema-only at exit 2', async () => {
      const dir = await projectDir();

      const run = await harness(ormConfig()).run(
        ['db', 'verify', '--signature-only', '--schema-only', '--json'],
        { cwd: dir },
      );

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'CLI.INVALID_VERIFY_MODE' },
      });
    });

    it('refuses --signature-only with --strict at exit 2', async () => {
      const dir = await projectDir();

      const run = await harness(ormConfig()).run(
        ['db', 'verify', '--signature-only', '--strict', '--json'],
        { cwd: dir },
      );

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'CLI.INVALID_VERIFY_MODE' },
      });
    });

    it('errors at exit 2 when the contract has not been emitted', async () => {
      const dir = await projectDir({ contract: false });

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({ ok: false, error: { code: 'CLI.FILE_NOT_FOUND' } });
      expect(diagnosticsOf(run)).toEqual([]);
    });

    it('errors at exit 2 when no connection is configured', async () => {
      const dir = await projectDir();

      const run = await harness(ormConfig({ db: undefined })).run(['db', 'verify', '--json'], {
        cwd: dir,
      });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'CONFIG.DB_CONNECTION_REQUIRED' },
      });
    });

    it('errors at exit 2 when no driver is configured', async () => {
      const dir = await projectDir();

      const run = await harness(ormConfig({ driver: undefined })).run(['db', 'verify', '--json'], {
        cwd: dir,
      });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'CONFIG.DRIVER_REQUIRED' },
      });
    });

    it('errors at exit 2 when the aggregate verifier refuses to run', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(
        notOk(
          new CliStructuredError(
            'MIGRATION.CONTRACT_SPACE_VIOLATION',
            'Contract-space verifier found a violation',
            { why: 'The signature rows and the on-disk migrations disagree.' },
          ),
        ),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'MIGRATION.CONTRACT_SPACE_VIOLATION' },
      });
    });

    it('errors at exit 2 when the driver throws, without leaking the connection string', async () => {
      const dir = await projectDir();
      mocks.verify.mockRejectedValue(new Error(`connect ECONNREFUSED for ${CONNECTION}`));

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });
      const settled = JSON.stringify(run.envelope);

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({ ok: false, error: { code: 'CLI.UNEXPECTED' } });
      expect(settled).not.toContain('secret');
      expect(mocks.close).toHaveBeenCalled();
    });

    it('strips the connection string from a driver error that carries an errno code', async () => {
      const dir = await projectDir();
      mocks.verify.mockRejectedValue(
        Object.assign(new Error(`connect ECONNREFUSED for ${CONNECTION}`), {
          code: 'ECONNREFUSED',
        }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });
      const settled = JSON.stringify(run.envelope);

      expect(run.exitCode).toBe(2);
      expect(settled).not.toContain('secret');
      expect(settled).toContain(MASKED_CONNECTION);
    });

    it('strips the connection string from a driver error that carries a SQLSTATE', async () => {
      const dir = await projectDir();
      mocks.verify.mockRejectedValue(
        Object.assign(new Error(`password authentication failed for ${CONNECTION}`), {
          code: '28P01',
        }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(JSON.stringify(run.envelope)).not.toContain('secret');
    });

    it('strips the connection string from the error meta and next actions', async () => {
      const dir = await projectDir();
      mocks.verify.mockRejectedValue(
        new CliStructuredError('CONTRACT.SIGNATURE_READ_FAILED', `Could not reach ${CONNECTION}`, {
          why: 'The driver refused the connection',
          nextActions: [
            {
              kind: 'run-command',
              label: `Check that ${CONNECTION} is reachable`,
              command: `psql ${CONNECTION}`,
            },
          ],
          meta: { connection: CONNECTION, attempts: 2, urls: [CONNECTION] },
        }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });
      const settled = JSON.stringify(run.envelope);

      expect(settled).not.toContain('secret');
      expect(settled).toContain(MASKED_CONNECTION);
    });

    it('reports a refused connection as every command does, with its driver code', async () => {
      const dir = await projectDir();
      mocks.verify.mockRejectedValue(refusedConnection());

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.exitCode).toBe(2);
      expect(erroredEnvelope(run).error).toEqual(reportedRefusedConnection('db verify'));
    });

    it('keeps the diagnostics of a structured driver error, without the connection string', async () => {
      const dir = await projectDir();
      mocks.verify.mockRejectedValue(refusedWithDiagnostics());

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'DRIVER.CONNECTION_FAILED' },
        diagnostics: reportedDiagnostics,
      });
      expect(JSON.stringify(run.envelope)).not.toContain('secret');
    });

    it('keeps the connection string out of a structured driver error too', async () => {
      const dir = await projectDir();
      mocks.verify.mockRejectedValue(
        new CliStructuredError('CONTRACT.SIGNATURE_READ_FAILED', `Could not reach ${CONNECTION}`, {
          why: `The driver refused ${CONNECTION}`,
        }),
      );

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'CONTRACT.SIGNATURE_READ_FAILED' },
      });
      expect(JSON.stringify(run.envelope)).not.toContain('secret');
    });
  });

  describe('a wiring bug', () => {
    it('reaches the engine as an internal error at exit 1', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ perSpace: [] }));

      const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(run.exitCode).toBe(1);
      expect(run.envelope).toMatchObject({ ok: false, error: { code: 'CLI.INTERNAL_ERROR' } });
    });

    it('still hangs up on the client', async () => {
      const dir = await projectDir();
      mocks.dbVerify.mockResolvedValue(aggregateOk({ perSpace: [] }));

      await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

      expect(mocks.close).toHaveBeenCalled();
    });
  });

  it('spells its exit codes in --help, which does not render the exitCodes map', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig()).run(['db', 'verify', '--help'], { cwd: dir });

    expect(`${run.stdout}${run.stderr}`).toContain('4 = drift or a contract signature finding');
  });

  it('does not turn a completed verification into a failure when the hang-up fails', async () => {
    const dir = await projectDir();
    mocks.close.mockRejectedValue(new Error('close on an unconnected client'));

    const run = await harness(ormConfig()).run(['db', 'verify', '--json'], { cwd: dir });

    expect(run.exitCode).toBe(0);
    expect(run.envelope?.ok).toBe(true);
  });
});
