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
  invocation: { cwd: '/work', configPath: undefined, dbGiven: false, refToAdvance: 'db' },
  familyInfersContract: true,
  signatureState: 'first-contract',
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

describe('a db init whose first contract conflicts with the database', () => {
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
        why: '`db init` creates what is missing and never changes what already exists, so the contract has to match what the database has.',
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
        'and not the database. If this is not your development database, add --no-advance-ref',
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

  it.each([
    [
      'in a project with neither migrations nor a `db` ref, moves that ref',
      false,
      ' --advance-ref db',
    ],
    ['in any other project, leaves the refs alone', true, ''],
  ])('when the run moves no ref, the printed db init %s', (_name, hasMigrationsOrDbRef, flag) => {
    const context = {
      invocation: { cwd: '/work', configPath: undefined, dbGiven: true },
      hasMigrationsOrDbRef,
    };
    const last = [
      planningFailed([refusedWidening], context),
      runFailed('MIGRATION.EXECUTION_FAILED', {}, context),
    ].map((error) => commandsOf(error).at(-1));

    expect(last).toEqual(Array(2).fill(`{bin} db init${flag} --db <url>`));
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
      'Make field "Item.code" optional in the contract source, because existing rows have no value for it. You can make it required afterwards, by a migration, once every row has a value',
    ],
    [
      'rows without a value for a field that is not named',
      runFailed('MIGRATION.PRECHECK_FAILED', { rowsWithoutValue: [{ ...rows, field: undefined }] }),
      'Make the field optional in the contract source, because existing rows have no value for it. You can make it required afterwards, by a migration, once every row has a value',
    ],
  ])('at %s, says what to change in the contract', (_name, error, label) => {
    expect(labelsOf(error)[0]).toBe(label);
    expect(commandsOf(error)).toEqual(['edit-file', ...TO_MATCH]);
  });

  it('at an operation that fails, says to read the message and to run db init again, and no more', () => {
    expect(runFailed('MIGRATION.EXECUTION_FAILED').nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          'Read what stopped the run in the message above. If something that the database already has breaks a rule of the contract, such as duplicates in a field that the contract makes unique, take that rule out of the contract source and emit the contract. Otherwise, resolve the cause',
      },
      { kind: 'run-command', label: 'Then run `db init` again', command: '{bin} db init' },
    ]);
  });

  it('after another command changed the database, says only to run it again', () => {
    expect(commandsOf(runFailed('MIGRATION.CONCURRENT_CHANGE'))).toEqual(['{bin} db init']);
  });

  it("in an extension's contract space, says to install another version, on a signed database too", () => {
    const error = runFailed(
      'MIGRATION.EXECUTION_FAILED',
      {},
      { failingSpace: 'audit', signatureState: 'signed-with-this-contract' },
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

const nameTaken = {
  failedPrecheck: {
    operationId: 'index.age',
    description: 'ensure index "age_idx" does not exist',
    planStartsFromSignature: false,
  },
};

describe('a db init on a database that is signed with this contract', () => {
  const signed = { signatureState: 'signed-with-this-contract' } as const;

  it.each([
    ['a refused plan', planningFailed([refusedWidening], signed)],
    ['a failed check', runFailed('MIGRATION.PRECHECK_FAILED', nameTaken, signed)],
  ])('after %s, gives db verify as the only step', (_name, error) => {
    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label:
          'The database is signed with this contract, but it has changed since. Look at what differs: the command only reads. If the change was meant, change the contract source to match it, emit the contract and run `db sign`. Otherwise, undo the change in the database',
        command: '{bin} db verify',
      },
    ]);
  });

  it('after an operation that fails, says to resolve the cause and run db init again', () => {
    expect(runFailed('MIGRATION.EXECUTION_FAILED', {}, signed).nextActions).toEqual([
      {
        kind: 'user-choice',
        label: 'Read what stopped the run in the message above, and resolve it',
      },
      { kind: 'run-command', label: 'Then run `db init` again', command: '{bin} db init' },
    ]);
  });
});

describe('a db init on a database that is signed with another contract', () => {
  const another = { signatureState: 'signed-with-another-contract' } as const;

  it.each([
    ['a refused plan', planningFailed([refusedWidening], another)],
    ['a plan refused only for a reserved name', planningFailed([reservedName], another)],
    ['a failed check', runFailed('MIGRATION.PRECHECK_FAILED', nameTaken, another)],
    ['a failed operation', runFailed('MIGRATION.EXECUTION_FAILED', {}, another)],
    ['a change by another command', runFailed('MIGRATION.CONCURRENT_CHANGE', {}, another)],
    [
      "a failure in an extension's contract space",
      runFailed('MIGRATION.EXECUTION_FAILED', {}, { ...another, failingSpace: 'audit' }),
    ],
  ])('after %s, says what the warning says, and gives no command as a step', (_name, error) => {
    expect(error.nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          "This database is signed with another contract, and `db init` is only for a database's first contract. If the database's contract is the newer one, deploy the newer application instead. Otherwise, use `{bin} db update`, and look at its `--dry-run` first, or use a migration. Whatever you run next, don't let it drop anything whose data you still need. Copy that data first, to its new place or into a backup",
      },
    ]);
  });
});

describe('the why of a conflict on a database that the application has signed', () => {
  it.each(['signed-with-this-contract', 'signed-with-another-contract'] as const)(
    'has only the cause when it is %s',
    (signatureState) => {
      const error = planningFailed([typeMismatch, refusedWidening], { signatureState });

      expect(error.meta?.['conflicts']).toEqual([
        { ...typeMismatch, why: 'Prisma cannot make this change.' },
        {
          ...refusedWidening,
          why: '`db init` creates what is missing and never changes what already exists.',
        },
      ]);
    },
  );
});

/** The design page "Changing a database" has the rule, and names the texts of planners and runners that still break it. */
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
