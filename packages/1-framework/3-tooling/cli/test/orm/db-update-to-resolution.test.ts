import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { MigrationPlanOperation } from '@internal/framework-components/control';
import {
  contractSnapshotDir,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { formatMigrationDirName, writeMigrationPackage } from '@internal/migration-tools/io';
import type { MigrationMetadata } from '@internal/migration-tools/metadata';
import { writeRef } from '@internal/migration-tools/refs';
import { ok } from '@internal/utils/result';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ControlClient, DbUpdateOptions } from '../../src/control-api/types';
import { BIN_GROUPS, createBinCommands } from '../../src/orm/cli';
import {
  askingToDelete,
  askingToDeleteAccount,
  askingToDeleteNamespace,
} from '../helpers/asking-to-delete-account';
import { createOrmTestCli } from '../helpers/orm-test-cli';
import { createTestProjectDir, writeProjectManifest } from '../utils/test-project-dir';

/**
 * `db update --to <bundle>` resolves the destination contract through the
 * on-disk aggregate: the migration package names the `to` hash, and the
 * contract handed to the control client comes from the snapshot store entry
 * for that hash — not the emitted contract.json.
 */

const mocks = {
  connect: vi.fn(),
  readSignature: vi.fn(),
  dbUpdate: vi.fn(),
  renderContractDts: vi.fn(),
  close: vi.fn(),
};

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

const HASH_A = `${'a'.repeat(64)}`;
const HASH_B = `${'b'.repeat(64)}`;
const ADDITIVE_OP: MigrationPlanOperation = {
  id: 'table.users',
  label: 'Create users',
  operationClass: 'additive',
};

const tempDirs: string[] = [];

/** Runs the command the settled result's diagnostic with `code` prints, as printed. */
function runPrintedCommand(cwd: string, json: readonly unknown[], code: string) {
  const command = JSON.stringify(json.at(-1)).match(
    new RegExp(`"code":"${escapeRegExp(code)}".*?"command":"([^"]*)"`),
  )?.[1];
  if (command === undefined) throw new Error(`no command printed for ${code}`);
  const [, ...argv] = command.replaceAll("'", '').split(' ');
  return harness(cwd).run([...argv, '--json'], { cwd });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

beforeEach(() => {
  mocks.connect.mockReset().mockResolvedValue(undefined);
  mocks.close.mockReset().mockResolvedValue(undefined);
  mocks.readSignature.mockReset().mockResolvedValue(null);
  mocks.dbUpdate.mockReset();
  mocks.renderContractDts
    .mockReset()
    .mockResolvedValue(ok({ contractDts: 'export type Contract = unknown;\n' }));
});

interface Fixture {
  readonly cwd: string;
  readonly dirNext: string;
  readonly endContract: Record<string, unknown>;
}

async function setupFixture(): Promise<Fixture> {
  const cwd = createTestProjectDir('orm-db-update-to');
  tempDirs.push(cwd);
  writeProjectManifest(cwd);
  const endContract = {
    storage: { storageHash: HASH_B },
    formatVersion: 1,
    target: 'postgres',
    targetFamily: 'sql',
  };
  await writeFile(
    join(cwd, 'contract.json'),
    JSON.stringify({
      storage: { storageHash: HASH_A },
      formatVersion: 1,
      target: 'postgres',
      targetFamily: 'sql',
    }),
  );
  const appDir = join(cwd, 'migrations', 'app');
  await mkdir(appDir, { recursive: true });
  const dirInit = formatMigrationDirName(new Date('2026-01-01T10:00:00Z'), 'init');
  const dirNext = formatMigrationDirName(new Date('2026-01-02T10:00:00Z'), 'add_users');
  for (const [dirName, from, to] of [
    [dirInit, null, HASH_A] as const,
    [dirNext, HASH_A, HASH_B] as const,
  ]) {
    const metadataBase: Omit<MigrationMetadata, 'migrationHash'> = {
      from,
      to,
      providedInvariants: [],
      createdAt: '2026-01-01T10:00:00.000Z',
    };
    const metadata: MigrationMetadata = {
      ...metadataBase,
      migrationHash: computeMigrationHash(metadataBase, [ADDITIVE_OP]),
    };
    await writeMigrationPackage(join(appDir, dirName), metadata, [ADDITIVE_OP]);
  }
  await writeContractSnapshot(join(cwd, 'migrations'), HASH_B, {
    contractJson: endContract,
    contractDts: 'export type Contract = unknown;\n',
  });
  return { cwd, dirNext, endContract };
}

const DESCRIPTOR = { familyId: 'sql', targetId: 'postgres', version: '1.0.0', create: () => ({}) };

function ormConfig(cwd: string): Record<string, unknown> {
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
    db: { connection: 'postgres://user:secret@localhost:5432/appdb' },
    contract: {
      source: { format: 'typescript', inputs: [], load: async () => ({}) },
      output: join(cwd, 'contract.json'),
      typesModule: '@acme/orm-db/contract-types',
    },
  };
}

function harness(cwd: string) {
  return createOrmTestCli({ commands, groups: BIN_GROUPS, orm: ormConfig(cwd) });
}

describe('db update --to bundle resolution', () => {
  it.each(['@empty', '@contract', '@db'])(
    'refuses the reserved reference %s with a structured envelope',
    async (input) => {
      const { cwd } = await setupFixture();

      const run = await harness(cwd).run(['db', 'update', '--to', input, '--dry-run', '--json'], {
        cwd,
      });

      expect(run.exitCode).toBe(2);
      expect(run.json.at(-1)).toMatchObject({
        kind: 'result',
        envelope: {
          ok: false,
          error: {
            code: 'MIGRATION.REF_WRONG_GRAMMAR',
            why: `"${input}" is a reserved reference; --to takes a migration destination recorded in the migrations directory (hash, prefix, ref name, migration directory name or path, or <dir>^)`,
            meta: { input, expectedGrammar: 'contract' },
          },
        },
      });
      expect(mocks.connect).not.toHaveBeenCalled();
      expect(mocks.dbUpdate).not.toHaveBeenCalled();
    },
  );

  it('refuses @db before it asks for a connection', async () => {
    const { cwd } = await setupFixture();

    const run = await createOrmTestCli({
      commands,
      groups: BIN_GROUPS,
      orm: { ...ormConfig(cwd), db: undefined },
    }).run(['db', 'update', '--to', '@db', '--json'], { cwd });

    expect(run.exitCode).toBe(2);
    expect(run.json.at(-1)).toMatchObject({
      kind: 'result',
      envelope: { ok: false, error: { code: 'MIGRATION.REF_WRONG_GRAMMAR' } },
    });
  });

  it.each([
    { flags: [], command: 'db update', after: '' },
    { flags: ['--advance-ref', 'staging'], command: 'db update', after: ' --advance-ref staging' },
    { flags: ['--dry-run'], command: 'db update --dry-run', after: '' },
    {
      flags: ['--permit-policy-change'],
      command: 'db update',
      after: ' --permit-policy-change',
      ref: 'production',
    },
    {
      flags: ['--rename', 'Profile:User', '--rename', 'User.name:User.fullName'],
      command: 'db update',
      after: ' --rename Profile:User --rename User.name:User.fullName',
    },
  ])(
    'keeps --to and $flags in the retry command when no connection is configured',
    async ({ flags, command, after, ref }) => {
      const { cwd, dirNext } = await setupFixture();
      if (ref !== undefined) {
        await writeRef(join(cwd, 'migrations', 'app', 'refs'), ref, {
          hash: HASH_B,
          invariants: [],
        });
      }
      const to = ref ?? dirNext;

      const run = await createOrmTestCli({
        commands,
        groups: BIN_GROUPS,
        orm: { ...ormConfig(cwd), db: undefined },
      }).run(['db', 'update', '--to', to, ...flags, '--json'], { cwd });

      expect(run.exitCode).toBe(2);
      expect(run.json.at(-1)).toMatchObject({
        kind: 'result',
        envelope: {
          ok: false,
          error: {
            code: 'CONFIG.DB_CONNECTION_REQUIRED',
            meta: { missingFlags: ['--db'] },
            nextActions: [
              expect.objectContaining({
                label: expect.stringContaining(
                  `Run \`prisma-test ${command} --to ${to}${after} --db $DATABASE_URL\``,
                ),
              }),
            ],
          },
        },
      });
      expect(mocks.connect).not.toHaveBeenCalled();
    },
  );

  it('errors on an invalid --advance-ref name with the structured ref envelope', async () => {
    const { cwd, dirNext } = await setupFixture();
    mocks.dbUpdate.mockResolvedValue(
      ok({
        ok: true,
        mode: 'apply',
        destination: { storageHash: HASH_B },
        summary: 'Applied',
      }),
    );

    const run = await harness(cwd).run(
      ['db', 'update', '--to', dirNext, '--advance-ref', 'BAD NAME', '--json'],
      { cwd },
    );

    expect(run.exitCode).toBe(2);
    expect(run.json.at(-1)).toMatchObject({
      kind: 'result',
      envelope: {
        ok: false,
        error: {
          code: 'MIGRATION.INVALID_REF_NAME',
          summary: 'Invalid ref name',
          why: expect.stringContaining('"BAD NAME" is invalid'),
          meta: { refName: 'BAD NAME' },
        },
      },
    });
  });

  it.each([
    { form: 'directory name', to: (dir: string) => dir },
    { form: 'directory path', to: (dir: string) => `migrations/app/${dir}` },
  ])(
    'hands the snapshot-store contract for the bundle destination named by its $form to the client on --dry-run, rendering its declarations once',
    async ({ to }) => {
      const { cwd, dirNext, endContract } = await setupFixture();
      mocks.dbUpdate.mockResolvedValue(
        ok({
          ok: true,
          mode: 'plan',
          plan: {
            operations: [{ id: 'table.users', label: 'Create users', operationClass: 'additive' }],
            preview: undefined,
          },
          destination: { storageHash: HASH_B },
          appliedStatements: [],
          dataLoss: [],
          accessChanges: [],
          summary: 'Plan ready',
        }),
      );

      const run = await harness(cwd).run(
        ['db', 'update', '--to', to(dirNext), '--dry-run', '--json'],
        { cwd },
      );

      expect(run.exitCode).toBe(0);
      const callContract = mocks.dbUpdate.mock.calls[0]![0].contract as Record<string, unknown>;
      expect(callContract).toEqual(endContract);
      expect(mocks.renderContractDts).toHaveBeenCalledTimes(1);
      expect(run.presented?.data).toEqual({
        ok: true,
        mode: 'plan',
        plan: {
          targetId: 'postgres',
          destination: { storageHash: HASH_B },
          operations: [{ id: 'table.users', label: 'Create users', operationClass: 'additive' }],
        },
        appliedStatements: [],
        dataLoss: [],
        accessChanges: [],
        removedNamespaces: [],
        addedNamespaces: [],
        advancedRef: null,
        plannedAdvanceRef: { name: 'db', hash: HASH_B },
        summary: 'Plan ready',
        timings: { total: expect.any(Number) },
      });
    },
  );

  it('repeats --to and --permit-policy-change in the apply a dry run suggests', async () => {
    const { cwd } = await setupFixture();
    await writeRef(join(cwd, 'migrations', 'app', 'refs'), 'production', {
      hash: HASH_B,
      invariants: [],
      policies: { change: ['migrate'] },
    });
    mocks.dbUpdate.mockResolvedValue(
      ok({
        ok: true,
        mode: 'plan',
        plan: { operations: [ADDITIVE_OP], preview: undefined },
        destination: { storageHash: HASH_B },
        appliedStatements: [],
        dataLoss: [],
        accessChanges: [],
        summary: 'Plan ready',
      }),
    );

    const run = await harness(cwd).run(
      ['db', 'update', '--to', 'production', '--permit-policy-change', '--dry-run'],
      { cwd, isTty: { stdout: true } },
    );

    expect(run.presented?.presentation.next).toEqual([
      {
        kind: 'run-command',
        label: 'Apply the planned operations',
        command: 'prisma-test db update --to production --permit-policy-change',
      },
    ]);
  });

  function updatedAt(hash: string) {
    return ok({
      ok: true,
      mode: 'apply',
      plan: { operations: [ADDITIVE_OP] },
      destination: { storageHash: hash },
      execution: { operationsPlanned: 1, operationsExecuted: 1 },
      signature: { storageHash: hash },
      appliedStatements: [],
      dataLoss: [],
      accessChanges: [],
      temporaryValues: [],
      summary: 'Database updated',
    });
  }

  it('prints a ref write it could not finish as the same run with --db <url>, without the statements', async () => {
    const { cwd } = await setupFixture();
    mocks.dbUpdate.mockResolvedValue(updatedAt(HASH_A));
    const snapshotsDir = join(cwd, 'migrations', 'snapshots');
    await chmod(snapshotsDir, 0o555);

    const run = await harness(cwd)
      .run(
        [
          'db',
          'update',
          '--db',
          'postgres://user:secret@localhost:5432/other',
          '--advance-ref',
          'staging',
          '--rename',
          'Profile:User',
          '--json',
        ],
        { cwd },
      )
      .finally(() => chmod(snapshotsDir, 0o755));

    expect(run.exitCode).toBe(0);
    const envelope = run.json.at(-1);
    expect(envelope).toMatchObject({
      kind: 'result',
      envelope: {
        ok: true,
        diagnostics: [
          {
            code: 'MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN',
            why: expect.stringMatching(/^Could not write it: .*EACCES/),
            nextActions: [
              {
                kind: 'run-command',
                command: 'prisma-test db update --advance-ref staging --db <url>',
              },
            ],
            meta: { hash: HASH_A, causeCode: 'EACCES' },
          },
          {
            code: 'MIGRATION.REF_NOT_WRITTEN',
            nextActions: [
              {
                kind: 'run-command',
                command: 'prisma-test db update --advance-ref staging --db <url>',
              },
            ],
          },
        ],
      },
    });
    expect(JSON.stringify(envelope)).not.toContain('Profile:User');
    expect(JSON.stringify(envelope)).not.toContain('secret');
  });

  it.each(
    [0o555, 0o000].flatMap((mode) =>
      [
        {
          statement: ['--rename', 'Account:Person'],
          applied: {
            verb: 'rename',
            statement: {
              kind: 'rename',
              subject: { kind: 'model', from: 'Account', to: 'Person' },
            },
            operationIndexes: [],
            description: 'rename model "Account" to "Person"',
          },
          answer: 'rename model "Account" to "Person"',
          repeat: ' The command below gives the same answer.',
          deleted: [],
          prompted: false,
        },
        ...[false, true].map((prompted) => ({
          statement: ['--delete', 'Account'],
          applied: {
            verb: 'delete',
            statement: { kind: 'delete', subject: { kind: 'model', model: 'Account' } },
            operationIndexes: [0],
            description: 'delete model "Account"',
          },
          answer: 'delete the rows of model "Account"',
          repeat:
            ' The command below gives the same answer. Its --delete also deletes rows of "Person" the app has written since this run, so run it before the app writes more.',
          deleted: [
            { subject: { kind: 'model', model: 'Account' }, text: 'Account', added: 'Person' },
          ],
          prompted,
        })),
        {
          statement: ['--delete', 'User.nick'],
          applied: {
            verb: 'delete',
            statement: {
              kind: 'delete',
              subject: { kind: 'field', model: 'User', field: 'nick' },
            },
            operationIndexes: [0],
            description: 'delete field "User.nick"',
          },
          answer: 'delete the values of field "User.nick"',
          repeat:
            ' The command below gives the same answer. Its --delete also deletes values of "User.alias" the app has written since this run, so run it before the app writes more.',
          deleted: [
            {
              subject: { kind: 'field', model: 'User', field: 'nick' },
              text: 'User.nick',
              added: 'User.alias',
              addedOptional: false,
            },
          ],
          prompted: false,
        },
        {
          statement: ['--delete', 'Status.CANCELLED'],
          applied: {
            verb: 'delete',
            statement: {
              kind: 'delete',
              subject: { kind: 'enumValue', enum: 'Status', member: 'CANCELLED' },
            },
            operationIndexes: [0],
            description: 'delete enum value "Status.CANCELLED"',
          },
          answer: 'delete enum value "Status.CANCELLED"',
          repeat:
            ' The command below gives the same answer. Its --delete acts again on every row that holds "cancelled", including rows the app has written since this run, so run it before the app writes more.',
          deleted: [
            {
              subject: { kind: 'enumValue', enum: 'Status', member: 'CANCELLED' },
              text: 'Status.CANCELLED',
              added: 'Status.VOIDED',
              enumValue: {
                value: '"cancelled"',
                enumText: 'Status',
                fields: [{ text: 'Task.status', list: false, optional: false }],
              },
            },
          ],
          prompted: false,
        },
        {
          statement: ['--delete', 'billing'],
          applied: {
            verb: 'delete',
            statement: {
              kind: 'delete',
              subject: { kind: 'model', namespaceId: 'billing', model: 'Invoice' },
            },
            operationIndexes: [0],
            description: 'delete model "billing.Invoice"',
          },
          answer: 'delete the rows of model "billing.Invoice"',
          repeat:
            ' The command below gives the same answer. Its --delete also deletes anything the app has written since this run where "billing.Invoice" was stored, so run it before the app writes more.',
          deleted: [
            {
              subject: { kind: 'model', namespaceId: 'billing', model: 'Invoice' },
              text: 'billing.Invoice',
            },
          ],
          prompted: false,
        },
      ].map((testCase) => ({ ...testCase, mode })),
    ),
  )(
    'says an answer at an unchanged storage was not recorded, and gives the command that records it, when the snapshot cannot be replaced: $statement, answered at the prompt $prompted, store mode $mode',
    async ({ statement, applied, answer, repeat, deleted, prompted, mode }) => {
      const { cwd } = await setupFixture();
      const stale = {
        storage: { storageHash: HASH_A },
        formatVersion: 1,
        target: 'postgres',
        targetFamily: 'sql',
        meta: { contract: 'earlier' },
      };
      await writeContractSnapshot(join(cwd, 'migrations'), HASH_A, {
        contractJson: stale,
        contractDts: 'export type Contract = unknown;\n',
      });
      const result = ok({
        ...updatedAt(HASH_A).value,
        originStorageHash: HASH_A,
        appliedStatements: [applied],
        ...(deleted.length === 0 ? {} : { deletedSubjects: deleted }),
      });
      mocks.dbUpdate.mockImplementation(
        statement[1] === 'billing'
          ? askingToDeleteNamespace('billing', 'Invoice', result)
          : statement[1] === 'Account'
            ? askingToDeleteAccount(result)
            : statement[0] === '--delete' && statement[1] !== undefined
              ? askingToDelete(statement[1], result)
              : async () => result,
      );
      const snapshotsDir = join(cwd, 'migrations', 'snapshots');
      await chmod(snapshotsDir, mode);

      const run = await harness(cwd)
        .run(
          ['db', 'update', '--no-advance-ref', ...(prompted ? [] : statement), '--json'],
          prompted ? { cwd, isTty: { stdin: true }, answers: ['delete'] } : { cwd },
        )
        .finally(() => chmod(snapshotsDir, 0o755));

      expect(run.exitCode).toBe(0);
      expect(run.json.at(-1)).toMatchObject({
        kind: 'result',
        envelope: {
          ok: true,
          diagnostics: [
            {
              code: 'MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN',
              severity: 'warn',
              summary: expect.stringMatching(
                new RegExp(
                  `^Database updated, but the contract snapshot \\S*migrations/snapshots/${HASH_A}/contract\\.json was not written$`,
                ),
              ),
              why: expect.stringMatching(
                new RegExp(
                  `^Could not write it: .*EACCES.*\\. This run's answer \\(${escapeRegExp(answer)}\\) is therefore not recorded, and the next db update against one of the databases whose structure already matches your contract asks again\\.${escapeRegExp(repeat)}$`,
                ),
              ),
              nextActions: [
                {
                  kind: 'run-command',
                  label:
                    'Once the snapshot store is writable, run db update again with the same statements, which records the answer',
                  command: `prisma-test db update --no-advance-ref ${statement.join(' ')}`,
                },
              ],
            },
          ],
        },
      });
      expect(
        JSON.parse(
          await readFile(
            join(contractSnapshotDir(join(cwd, 'migrations'), HASH_A), 'contract.json'),
            'utf-8',
          ),
        ),
      ).toMatchObject({ meta: { contract: 'earlier' } });

      const recorded = await runPrintedCommand(
        cwd,
        run.json,
        'MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN',
      );
      expect(recorded.exitCode).toBe(0);
      if (applied.verb === 'rename') {
        expect(mocks.dbUpdate.mock.lastCall?.[0].statements).toContainEqual({
          verb: 'rename',
          text: 'Account:Person',
        });
      }
      expect(
        JSON.parse(
          await readFile(
            join(contractSnapshotDir(join(cwd, 'migrations'), HASH_A), 'contract.json'),
            'utf-8',
          ),
        ),
      ).not.toHaveProperty('meta');
    },
  );

  it('says that several answers at an unchanged storage were not recorded, and what each --delete of the command that records them also deletes', async () => {
    const { cwd } = await setupFixture();
    await writeContractSnapshot(join(cwd, 'migrations'), HASH_A, {
      contractJson: {
        storage: { storageHash: HASH_A },
        formatVersion: 1,
        target: 'postgres',
        targetFamily: 'sql',
        meta: { contract: 'earlier' },
      },
      contractDts: 'export type Contract = unknown;\n',
    });
    const result = ok({
      ...updatedAt(HASH_A).value,
      originStorageHash: HASH_A,
      appliedStatements: [
        {
          verb: 'delete',
          statement: { kind: 'delete', subject: { kind: 'model', model: 'Account' } },
          operationIndexes: [0],
          description: 'delete model "Account"',
        },
        {
          verb: 'delete',
          statement: { kind: 'delete', subject: { kind: 'field', model: 'User', field: 'nick' } },
          operationIndexes: [1],
          description: 'delete field "User.nick"',
        },
      ],
      deletedSubjects: [
        { subject: { kind: 'model', model: 'Account' }, text: 'Account', added: 'Person' },
        {
          subject: { kind: 'field', model: 'User', field: 'nick' },
          text: 'User.nick',
          added: 'User.alias',
          addedOptional: true,
        },
      ],
    });
    mocks.dbUpdate.mockImplementation(async (options: DbUpdateOptions) => {
      if (options.mode === 'apply') {
        await options.answerQuestions(
          ['Account', 'User.nick'].map((subject) => ({
            question: `Deleting deletes the data of "${subject}".`,
            subject,
            verbs: ['delete'],
            forms: {},
            validate: (_verb: string, text: string) =>
              text === subject ? undefined : `Write ${subject}.`,
          })),
        );
      }
      return result;
    });
    const snapshotsDir = join(cwd, 'migrations', 'snapshots');
    await chmod(snapshotsDir, 0o555);

    const run = await harness(cwd)
      .run(
        [
          'db',
          'update',
          '--no-advance-ref',
          '--delete',
          'Account',
          '--delete',
          'User.nick',
          '--json',
        ],
        { cwd },
      )
      .finally(() => chmod(snapshotsDir, 0o755));

    expect(run.exitCode).toBe(0);
    const [diagnostic] = (
      run.json.at(-1) as unknown as { envelope: { diagnostics: { code: string; why: string }[] } }
    ).envelope.diagnostics;
    expect(diagnostic?.code).toBe('MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN');
    const why = diagnostic?.why ?? '';
    expect(why).toMatch(/^Could not write it: EACCES/);
    expect(why.slice(why.indexOf("This run's"))).toBe(
      'This run\'s answers (delete the rows of model "Account" and delete the values of field "User.nick") are therefore not recorded, and the next db update against one of the databases whose structure already matches your contract asks again. The command below gives the same answers. Its --delete Account also deletes rows of "Person" the app has written since this run. Its --delete User.nick also deletes values of "User.alias" the app has written since this run. So run it before the app writes more.',
    );
  });

  it('gives the ref warning the command that records the answer when neither the snapshot nor the ref can be written', async () => {
    const { cwd } = await setupFixture();
    await rm(
      join(
        cwd,
        'migrations',
        'app',
        formatMigrationDirName(new Date('2026-01-01T10:00:00Z'), 'init'),
      ),
      {
        recursive: true,
      },
    );
    await writeContractSnapshot(join(cwd, 'migrations'), HASH_A, {
      contractJson: {
        storage: { storageHash: HASH_A },
        formatVersion: 1,
        target: 'postgres',
        targetFamily: 'sql',
        meta: { contract: 'earlier' },
      },
      contractDts: 'export type Contract = unknown;\n',
    });
    const result = ok({
      ...updatedAt(HASH_A).value,
      originStorageHash: HASH_A,
      appliedStatements: [
        {
          verb: 'rename',
          statement: { kind: 'rename', subject: { kind: 'model', from: 'Account', to: 'Person' } },
          operationIndexes: [],
          description: 'rename model "Account" to "Person"',
        },
      ],
    });
    mocks.dbUpdate.mockImplementation(async () => result);
    const snapshotsDir = join(cwd, 'migrations', 'snapshots');
    const refsDir = join(cwd, 'migrations', 'app', 'refs');
    await mkdir(refsDir, { recursive: true });
    await chmod(snapshotsDir, 0o555);
    await chmod(refsDir, 0o555);

    const run = await harness(cwd)
      .run(['db', 'update', '--rename', 'Account:Person', '--json'], { cwd })
      .finally(() => Promise.all([chmod(snapshotsDir, 0o755), chmod(refsDir, 0o755)]));

    expect(run.exitCode).toBe(0);
    expect(run.json.at(-1)).toMatchObject({
      kind: 'result',
      envelope: {
        ok: true,
        diagnostics: [
          {
            code: 'MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN',
            nextActions: [{ command: 'prisma-test db update --rename Account:Person' }],
          },
          {
            code: 'MIGRATION.REF_NOT_WRITTEN',
            why: expect.stringMatching(
              /\. The command below runs db update again with this run's statements, which records the answer the contract snapshot warning names$/,
            ),
            nextActions: [
              {
                kind: 'run-command',
                label:
                  'Once the directories are writable, run db update again with the same statements: it records this run\'s answer and writes ref "db"',
                command: 'prisma-test db update --advance-ref db --rename Account:Person',
              },
            ],
          },
        ],
      },
    });

    const recorded = await runPrintedCommand(cwd, run.json, 'MIGRATION.REF_NOT_WRITTEN');
    expect(recorded.exitCode).toBe(0);
    expect(mocks.dbUpdate.mock.lastCall?.[0].statements).toContainEqual({
      verb: 'rename',
      text: 'Account:Person',
    });
    expect(
      JSON.parse(await readFile(join(cwd, 'migrations', 'app', 'refs', 'db.json'), 'utf-8')),
    ).toMatchObject({ hash: HASH_A });
    expect(
      JSON.parse(
        await readFile(
          join(contractSnapshotDir(join(cwd, 'migrations'), HASH_A), 'contract.json'),
          'utf-8',
        ),
      ),
    ).not.toHaveProperty('meta');
  });

  it('prints migration ref set for a ref write it could not finish after --to, since a migration ends there', async () => {
    const { cwd } = await setupFixture();
    const refsDir = join(cwd, 'migrations', 'app', 'refs');
    await writeRef(refsDir, 'production', {
      hash: HASH_B,
      invariants: [],
      policies: { change: ['migrate', 'reconcile'] },
    });
    mocks.dbUpdate.mockResolvedValue(updatedAt(HASH_B));
    await chmod(refsDir, 0o555);

    const run = await harness(cwd)
      .run(
        [
          'db',
          'update',
          '--to',
          'production',
          '--permit-policy-change',
          '--advance-ref',
          'staging',
          '--rename',
          'Profile:User',
          '--json',
        ],
        { cwd },
      )
      .finally(() => chmod(refsDir, 0o755));

    expect(run.exitCode).toBe(0);
    expect(run.json.at(-1)).toMatchObject({
      kind: 'result',
      envelope: {
        ok: true,
        diagnostics: [
          {
            code: 'MIGRATION.REF_NOT_WRITTEN',
            nextActions: [
              { kind: 'run-command', command: `prisma-test migration ref set staging ${HASH_B}` },
            ],
          },
        ],
      },
    });
  });

  it('hands the client the emitted contract hash, not the hash of the contract --to names', async () => {
    const { cwd } = await setupFixture();
    await writeRef(join(cwd, 'migrations', 'app', 'refs'), 'production', {
      hash: HASH_B,
      invariants: [],
    });
    mocks.dbUpdate.mockResolvedValue(
      ok({
        ok: true,
        mode: 'plan',
        plan: { operations: [], preview: undefined },
        destination: { storageHash: HASH_B },
        appliedStatements: [],
        dataLoss: [],
        accessChanges: [],
        summary: 'Plan ready',
      }),
    );

    await harness(cwd).run(['db', 'update', '--to', 'production', '--dry-run', '--json'], { cwd });

    const [options] = mocks.dbUpdate.mock.calls[0]!;
    expect(options.contract.storage.storageHash).toBe(HASH_B);
    expect(options.emittedContractHash).toBe(HASH_A);
  });

  it('hands the client the whole ref --to names, and no ref for a migration name', async () => {
    const { cwd, dirNext } = await setupFixture();
    const policies = { change: ['migrate'] } as const;
    await writeRef(join(cwd, 'migrations', 'app', 'refs'), 'production', {
      hash: HASH_B,
      invariants: [],
      policies,
    });
    mocks.dbUpdate.mockResolvedValue(
      ok({
        ok: true,
        mode: 'plan',
        plan: { operations: [], preview: undefined },
        destination: { storageHash: HASH_B },
        appliedStatements: [],
        dataLoss: [],
        accessChanges: [],
        summary: 'Plan ready',
      }),
    );

    await harness(cwd).run(['db', 'update', '--to', 'production', '--dry-run', '--json'], { cwd });
    await harness(cwd).run(['db', 'update', '--to', dirNext, '--dry-run', '--json'], { cwd });
    await harness(cwd).run(
      ['db', 'update', '--to', 'production', '--permit-policy-change', '--dry-run', '--json'],
      { cwd },
    );

    expect(
      mocks.dbUpdate.mock.calls.map(([options]) => [
        options.ref,
        options.permitPolicyChange,
        options.invocation.rerunArgs,
      ]),
    ).toEqual([
      [
        { name: 'production', hash: HASH_B, invariants: [], policies },
        undefined,
        ['--to', 'production'],
      ],
      [undefined, undefined, ['--to', dirNext]],
      [
        { name: 'production', hash: HASH_B, invariants: [], policies },
        true,
        ['--to', 'production', '--permit-policy-change'],
      ],
    ]);
  });
});

describe('db update --permit-policy-change without a ref', () => {
  it.each([
    { to: 'a hash', arg: () => HASH_B },
    { to: 'a migration', arg: (dirNext: string) => dirNext },
    { to: 'nothing', arg: () => undefined },
  ])('refuses the flag before it connects when --to names $to', async ({ arg }) => {
    const { cwd, dirNext } = await setupFixture();
    const to = arg(dirNext);
    const recovery =
      'Name the ref whose policies to write with --to <ref>, or leave out --permit-policy-change.';

    const run = await harness(cwd).run(
      [
        'db',
        'update',
        ...(to === undefined ? [] : ['--to', to]),
        '--permit-policy-change',
        '--dry-run',
        '--json',
      ],
      { cwd },
    );

    expect({ exitCode: run.exitCode, connected: mocks.connect.mock.calls.length }).toEqual({
      exitCode: 2,
      connected: 0,
    });
    expect(run.json.at(-1)).toMatchObject({
      envelope: {
        ok: false,
        error: {
          code: 'CLI.INVALID_ARGUMENTS',
          summary: '--permit-policy-change needs --to <ref>',
          why:
            to === undefined
              ? 'No ref was given, so there are no policies to write.'
              : `${to} is not a ref, so it declares no policies to write.`,
          nextActions: [{ kind: 'user-choice', label: recovery }],
          meta: { command: 'db update', ...(to === undefined ? {} : { to }) },
        },
      },
    });
  });
});

describe('db update --to <ref> --backfill', () => {
  const HASH_C = `${'c'.repeat(64)}`;

  /** A migration from A to C, so a database at C has no migration that leads to B. */
  async function besideTheHistory(cwd: string): Promise<void> {
    const metadataBase: Omit<MigrationMetadata, 'migrationHash'> = {
      from: HASH_A,
      to: HASH_C,
      providedInvariants: [],
      createdAt: '2026-01-03T10:00:00.000Z',
    };
    await writeMigrationPackage(
      join(
        cwd,
        'migrations',
        'app',
        formatMigrationDirName(new Date('2026-01-03T10:00:00Z'), 'other'),
      ),
      { ...metadataBase, migrationHash: computeMigrationHash(metadataBase, [ADDITIVE_OP]) },
      [ADDITIVE_OP],
    );
  }

  it('plans to the ref from where the database is', async () => {
    const { cwd } = await setupFixture();
    await besideTheHistory(cwd);
    await writeRef(join(cwd, 'migrations', 'app', 'refs'), 'production', {
      hash: HASH_B,
      invariants: [],
    });
    mocks.readSignature.mockResolvedValue({ storageHash: HASH_C, invariants: [] });

    const run = await harness(cwd).run(
      ['db', 'update', '--to', 'production', '--permit-policy-change', '--backfill', 'User.email'],
      { cwd },
    );

    expect(stripAnsi(run.stderr)).toContain(
      `prisma-test migration plan --from ${HASH_C} --to production --backfill User.email`,
    );
    expect(mocks.dbUpdate).not.toHaveBeenCalled();
  });

  it('applies the migration on disk that leads to the ref, and plans none beside it', async () => {
    const { cwd } = await setupFixture();
    await writeRef(join(cwd, 'migrations', 'app', 'refs'), 'production', {
      hash: HASH_B,
      invariants: [],
    });
    mocks.readSignature.mockResolvedValue({ storageHash: HASH_A, invariants: [] });

    const run = await harness(cwd).run(
      ['db', 'update', '--to', 'production', '--permit-policy-change', '--backfill', 'User.email'],
      { cwd },
    );

    const output = stripAnsi(run.stderr);
    expect(output).not.toContain('prisma-test migration plan');
    expect(output).toContain(
      'Then apply the migrations on disk: prisma-test db migrate --to production --permit-policy-change',
    );
  });
});
