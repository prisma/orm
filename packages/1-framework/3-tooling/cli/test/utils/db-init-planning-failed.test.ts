import {
  type MigrationPlannerConflict,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { describe, expect, it } from 'vitest';
import type { CliStructuredError } from '../../src/utils/cli-errors';
import {
  type DbInitFailureContext,
  dbInitPlanningFailedError,
  dbInitRunnerFailureError,
} from '../../src/utils/db-init-failure';

const typeMismatch = {
  kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
  summary: 'Column "user"."age" changes type',
  why: 'Use `migration new` to author a custom migration for this change.',
};
const refusedWidening = {
  kind: 'MIGRATION.POLICY_VIOLATION',
  summary: 'widening operation disallowed: Drop index age_idx',
  why: 'Run `prisma db update` instead.',
  refusedOperationClass: 'widening',
} as const;
const reservedName = {
  kind: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
  summary: 'Namespace "prisma" is reserved',
  why: 'Give the namespace another name.',
};

const CONTEXT: DbInitFailureContext = {
  invocation: { cwd: '/work', configPath: undefined, dbGiven: false },
  familyInfersContract: true,
  applicationSigned: false,
  hasMigrationsOrDbRef: false,
};
const planningFailed = (
  conflicts: readonly MigrationPlannerConflict[],
  context: Partial<DbInitFailureContext> = {},
) => dbInitPlanningFailedError(conflicts, { ...CONTEXT, ...context, targetId: 'postgres' });

type RunFailure = Parameters<typeof migrationRunnerFailure>;
const runFailed = (
  code: RunFailure[0],
  facts: Parameters<typeof dbInitRunnerFailureError>[1] = {},
  {
    failingSpace = 'app',
    ...context
  }: Partial<DbInitFailureContext> & { failingSpace?: string } = {},
) =>
  dbInitRunnerFailureError(
    migrationRunnerFailure(code, 'It failed', { meta: { failingSpace } }),
    facts,
    {
      ...CONTEXT,
      ...context,
    },
  );

const commandsOf = ({ nextActions = [] }: CliStructuredError) =>
  (nextActions as readonly NextAction[]).map((action) =>
    action.kind === 'run-command' ? action.command : action.kind,
  );
const labelsOf = ({ nextActions = [] }: CliStructuredError) =>
  (nextActions as readonly NextAction[]).map(({ label }) => label);

const TO_MATCH = [
  '{bin} contract infer --output database-contract.psl',
  '{bin} contract emit',
  '{bin} db sign',
  '{bin} db init',
];
const missingPrivilege =
  'If something else stopped `db init`, such as a missing privilege or a lost connection, resolve that, and then run it again';

describe('a db init whose contract conflicts with a database that the application has not signed', () => {
  it('says to change the contract, to sign when nothing is new, and to run db init again otherwise', () => {
    expect(planningFailed([refusedWidening]).nextActions).toEqual([
      {
        kind: 'edit-file',
        label:
          'Change the contract source for each conflict that this error lists: match what the database has, and leave out what Prisma cannot create',
      },
      {
        kind: 'run-command',
        label:
          'To see what the database has, let Prisma write it to database-contract.psl, and copy what you need from there into your contract source. Prisma does not read this file. If Prisma cannot do this for your database, the command says so and writes nothing',
        command: '{bin} contract infer --output database-contract.psl',
      },
      {
        kind: 'run-command',
        label: 'Once the contract source is changed, emit the contract',
        command: '{bin} contract emit',
      },
      {
        kind: 'run-command',
        label:
          'If the emitted contract only describes what the database already has, sign the database, which records the contract there and changes nothing in the schema or the data. If this finds a difference, change the contract source again, and not the database',
        command: '{bin} db sign',
      },
      {
        kind: 'run-command',
        label:
          'If the emitted contract also declares something new that Prisma should create, run `db init` again',
        command: '{bin} db init',
      },
    ]);
  });

  it('gives each conflict a why that holds for db init, and leaves those of other kinds as they are', () => {
    const error = planningFailed([typeMismatch, refusedWidening, reservedName]);

    expect(error.meta?.['conflicts']).toEqual([
      {
        ...typeMismatch,
        why: 'Prisma cannot make this change. Change the contract source so that it no longer asks for it.',
      },
      {
        ...refusedWidening,
        why: '`db init` only adds what the database lacks, so the contract has to match what the database has.',
      },
      reservedName,
    ]);
    expect(commandsOf(error)).toEqual(['edit-file', ...TO_MATCH]);
  });

  it('keeps the planning failure as it is when every conflict is of another kind', () => {
    const error = planningFailed([reservedName]);

    expect({ fix: error.fix, conflicts: error.meta?.['conflicts'] }).toEqual({
      fix: reservedName.why,
      conflicts: [reservedName],
    });
  });

  it('leaves out contract infer for a family that does not have it', () => {
    expect(commandsOf(planningFailed([typeMismatch], { familyInfersContract: false }))).toEqual([
      'edit-file',
      ...TO_MATCH.slice(1),
    ]);
  });

  it('says when to keep the `db` ref, in a project that has one or has migrations', () => {
    const labels = labelsOf(planningFailed([refusedWidening], { hasMigrationsOrDbRef: true }));

    expect(labels).toContainEqual(
      expect.stringContaining(
        '. If this is not your development database, add --no-advance-ref, so that the next migration plan still starts at the contract of that one',
      ),
    );
  });

  it('repeats --db, --config and the ref flags of the run', () => {
    const invocation = {
      cwd: '/work',
      configPath: 'app/prisma.config.ts',
      dbGiven: true,
      rerunArgs: ['--no-advance-ref'],
    };
    const error = planningFailed([refusedWidening], { invocation, hasMigrationsOrDbRef: true });

    expect(commandsOf(error)).toEqual([
      'edit-file',
      '{bin} contract infer --output database-contract.psl --config app/prisma.config.ts --db <url>',
      '{bin} contract emit --config app/prisma.config.ts',
      '{bin} db sign --no-advance-ref --config app/prisma.config.ts --db <url>',
      '{bin} db init --no-advance-ref --config app/prisma.config.ts --db <url>',
    ]);
    expect(error.fix).not.toContain('add --no-advance-ref');
  });

  it('after a dry run, gives no step that writes', () => {
    const invocation = { ...CONTEXT.invocation, dryRun: true };

    expect(commandsOf(planningFailed([refusedWidening], { invocation }))).toEqual([
      'edit-file',
      '{bin} contract infer --output database-contract.psl',
      '{bin} contract emit',
      '{bin} db init --dry-run',
    ]);
  });
});

describe('a db init that stops while it runs', () => {
  const rows = { reason: 'newField', rows: 3, discriminator: false } as const;

  it.each([
    [
      'a check before an operation',
      runFailed('MIGRATION.PRECHECK_FAILED', {
        failedPrecheck: {
          operationId: 'index.age',
          description: 'ensure index "age_idx" does not exist',
          planStartsFromSignature: false,
        },
      }),
      'The database already has something that this contract collides with, such as an index of the same name. Change the contract source so that it matches what the database has, or uses another name',
    ],
    [
      'rows without a value',
      runFailed('MIGRATION.PRECHECK_FAILED', {
        rowsWithoutValue: [{ ...rows, field: 'Item.code' }],
      }),
      'Make field "Item.code" optional in the contract source, because existing rows have no value for it',
    ],
    [
      'rows without a value for a field that is not named',
      runFailed('MIGRATION.PRECHECK_FAILED', { rowsWithoutValue: [{ ...rows, field: undefined }] }),
      'Make the field optional in the contract source, because existing rows have no value for it',
    ],
  ])('at %s, says what to change in the contract', (_name, error, label) => {
    expect(labelsOf(error)[0]).toBe(label);
    expect(commandsOf(error)).toEqual(['edit-file', ...TO_MATCH]);
  });

  it('at an operation that fails, tells a conflict from another cause', () => {
    const error = runFailed('MIGRATION.EXECUTION_FAILED');

    expect(labelsOf(error).slice(0, 2)).toEqual([
      'If the database refused the change because of what it has, such as equal values where the contract allows each only once, take that out of the contract source',
      missingPrivilege,
    ]);
    expect(commandsOf(error)).toEqual(['edit-file', '{bin} db init', ...TO_MATCH]);
  });

  it('after another command changed the database, says only to run it again', () => {
    expect(commandsOf(runFailed('MIGRATION.CONCURRENT_CHANGE'))).toEqual(['{bin} db init']);
  });

  it("in an extension's contract space, says to install another version, on a signed database too", () => {
    const error = runFailed(
      'MIGRATION.EXECUTION_FAILED',
      {},
      { failingSpace: 'audit', applicationSigned: true },
    );

    expect(labelsOf(error)).toEqual([
      'If the contract of the extension with contract space "audit" conflicts with what the database has, install another version of the extension',
      missingPrivilege,
      'Once another version of the extension is installed, emit the contract',
      'Once the contract is emitted with that version, run `db init` again',
    ]);
  });

  it("at an extension's migration that does more than add, names db migrate and when it helps", () => {
    const error = runFailed(
      'MIGRATION.POLICY_VIOLATION',
      {},
      { failingSpace: 'audit', invocation: { ...CONTEXT.invocation, dbGiven: true } },
    );

    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label:
          'A migration of the extension with contract space "audit" does more than add, so `db init` cannot run it. If the database is empty and the project has migrations, run `db migrate`, which runs those of the extension and of the project. Otherwise stop here',
        command: '{bin} db migrate --db <url>',
      },
    ]);
  });
});

describe('a db init on a database that the application has signed', () => {
  it.each([
    ['a refused plan', planningFailed([refusedWidening], { applicationSigned: true })],
    ['a failed run', runFailed('MIGRATION.EXECUTION_FAILED', {}, { applicationSigned: true })],
  ])('after %s, gives db verify as the only step', (_name, error) => {
    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label:
          'The database already has a contract signature, so `db init` is not the command for it. See how it differs from the contract, which changes nothing',
        command: '{bin} db verify',
      },
    ]);
  });
});

/** The rule of the design page "Changing a database", for the texts of the CLI. The page names the texts of a runner that still break it. */
describe('no text of the CLI on a conflict advises a change to the database', () => {
  it.each([
    ['a refused plan', planningFailed([typeMismatch, refusedWidening])],
    ['a failed operation', runFailed('MIGRATION.EXECUTION_FAILED')],
    [
      'rows without a value',
      runFailed('MIGRATION.PRECHECK_FAILED', {
        rowsWithoutValue: [
          { field: 'Item.code', reason: 'newField', rows: 3, discriminator: false },
        ],
      }),
    ],
  ])('after %s', (_name, error) => {
    const texts = JSON.stringify([error.why, error.fix, error.nextActions, error.meta]);

    expect(texts).not.toMatch(/db update|db migrate|migration (new|plan)/);
  });
});

describe('dbInitPlanningFailedError for a conflict kind that is not a code', () => {
  it('is a bug in the target, which it names', () => {
    expect(() => planningFailed([{ kind: 'policy-violation', summary: 'refused' }])).toThrow(
      expect.objectContaining({
        name: 'InvariantError',
        message: expect.stringMatching(/"postgres" target.*"policy-violation"/),
      }),
    );
  });
});
