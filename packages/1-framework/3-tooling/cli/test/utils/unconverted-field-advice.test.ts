import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { chooseAction, editFileAction } from '../../src/utils/next-actions';
import { adviceText } from '../helpers/advice';
import { dbUpdateError, migrateError } from './runner-failure-errors';

const LATER = 'later' as unknown as FutureCase;

const runnerFailed = {
  summary: 'Operation alterType.user.age failed during execution: alter type of "age"',
  why: 'invalid input syntax for type integer: "abc"',
} as const;

const FROM = 'a'.repeat(64);
const PROJECT = '/work/app';
const FROM_PROJECT = { cwd: PROJECT, configPath: undefined, dbGiven: false };

describe('the advice for a type change whose cast failed', () => {
  it('points db update to a migration with --convert, from the contract the database is at', () => {
    expect(
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          failedTypeChange: { field: 'User.age', by: 'cast', reason: 'value' },
          planFrom: FROM,
        },
        FROM_PROJECT,
      ).nextActions,
    ).toEqual([
      chooseAction(
        'A value of field "User.age" cannot be converted to its new type by the database\'s cast. Plan the change with `{bin} migration plan --from aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --convert User.age`; then write the conversion in the migration.ts that plan writes; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `{bin} db migrate`',
      ),
      chooseAction(
        "Or: Change the value the failure names so the database's cast accepts it, then run `{bin} db update`",
      ),
    ]);
  });

  it('points db migrate to writing a conversion in the failed migration, or to planning it again from its origin with --convert', () => {
    expect(
      migrateError(
        {
          ...runnerFailed,
          failedTypeChange: { field: 'My Model.age', by: 'cast', reason: 'value' },
          failedMigration: {
            directory: `${PROJECT}/migrations/app/20261012T1041_lossy`,
            from: FROM,
          },
        },
        FROM_PROJECT,
      ).nextActions,
    ).toEqual([
      editFileAction(
        'A value of field "My Model.age" cannot be converted to its new type by the database\'s cast. `migrations/app/20261012T1041_lossy/migration.ts` changes field "My Model.age" with the database\'s cast, which met a value it cannot cast: replace that cast with your own conversion of the values; then run `node migrations/app/20261012T1041_lossy/migration.ts`; then run `{bin} db migrate`',
      ),
      chooseAction(
        "Or: Change the value the failure names so the database's cast accepts it, then run `{bin} db migrate`",
      ),
      chooseAction(
        "Or: Copy any code you wrote in the migration.ts of `migrations/app/20261012T1041_lossy`; then delete `migrations/app/20261012T1041_lossy`; then plan the migration again with `{bin} migration plan --from aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --name lossy --convert 'My Model.age'`, adding any other statements you planned the migration with except any `--delete 'My Model.age'`; then add the code you copied to the migration.ts that plan writes, and fill in the rest of it; then run that migration.ts with the `node` command `migration plan` prints; then run `{bin} db migrate`",
      ),
    ]);
  });

  it('words a cast failure of a reason a later release adds without naming a cause', () => {
    const advice = migrateError(
      {
        ...runnerFailed,
        failedTypeChange: { field: 'User.age', by: 'cast', reason: 'timedOut' },
        failedMigration: { directory: `${PROJECT}/migrations/app/20261012T1041_lossy`, from: FROM },
      },
      FROM_PROJECT,
    ).nextActions?.[0]?.label;

    expect(advice).toMatch(
      /^The database's cast of field "User\.age" to its new type failed\. `migrations\/app\/20261012T1041_lossy\/migration\.ts` changes field "User\.age" with the database's cast, which failed: replace that cast with your own conversion/,
    );
  });

  it.each([
    [
      'the failed migration',
      { directory: `${PROJECT}/migrations/app/20261012T1041_lossy`, from: FROM },
      'The change of field "User.age" to its new type failed. Check how `migrations/app/20261012T1041_lossy/migration.ts` converts the values of field "User.age"; then run `node migrations/app/20261012T1041_lossy/migration.ts`; then run `{bin} db migrate`',
    ],
    [
      'a migration it does not know',
      undefined,
      'The change of field "User.age" to its new type failed. Find the migration that changes field "User.age" with `{bin} migration list`; then check how it converts the values of the field; then run `{bin} db migrate`',
    ],
  ])(
    'advises on a type change converted in a way a later release adds, naming no cast, for %s',
    (_, failedMigration, advice) => {
      expect(
        migrateError(
          {
            ...runnerFailed,
            failedTypeChange: { field: 'User.age', by: LATER, reason: 'timedOut' },
            ...(failedMigration === undefined ? {} : { failedMigration }),
          },
          FROM_PROJECT,
        ).nextActions?.[0]?.label,
      ).toBe(advice);
    },
  );

  it('says the failed migration casts the field with a cast the database does not have, when it has none', () => {
    const advice = migrateError(
      {
        ...runnerFailed,
        failedTypeChange: { field: 'User.age', by: 'cast', reason: 'noCast' },
        failedMigration: { directory: `${PROJECT}/migrations/app/20261012T1041_lossy`, from: FROM },
      },
      FROM_PROJECT,
    ).nextActions?.map(({ label }) => label);

    expect(advice?.[1]).toMatch(/^Or: Copy any code /);
    expect(advice?.[0]).toMatch(
      /^The database has no cast from the old type of field "User\.age" to its new type\. `migrations\/app\/20261012T1041_lossy\/migration\.ts` changes field "User\.age" with a cast the database does not have between these types: replace it with your own conversion of the values; then run `node migrations\/app\/20261012T1041_lossy\/migration\.ts`; then run `\{bin\} db migrate`$/,
    );
  });

  it('says the database has no cast between the types when it has none', () => {
    expect(
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          failedTypeChange: { field: 'T.d', by: 'cast', reason: 'noCast' },
          planFrom: FROM,
        },
        FROM_PROJECT,
      ).nextActions,
    ).toEqual([
      chooseAction(
        'The database has no cast from the old type of field "T.d" to its new type. Plan the change with `{bin} migration plan --from aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --convert T.d`; then write the conversion in the migration.ts that plan writes; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `{bin} db migrate`',
      ),
    ]);
  });

  it('prints no migration plan for db update when no migration records the contract the database is at', () => {
    expect(
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          failedTypeChange: { field: 'T.d', by: 'cast', reason: 'noCast' },
        },
        FROM_PROJECT,
      ).nextActions,
    ).toEqual([
      chooseAction(
        'The database has no cast from the old type of field "T.d" to its new type. No migration can be planned for the change. No migration records contract cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc, and `migration plan` starts only from a contract a migration records',
      ),
    ]);
  });

  it('says for db update why no migration can be planned before it says to change the value that the cast refused', () => {
    expect(
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          failedTypeChange: { field: 'T.d', by: 'cast', reason: 'value' },
        },
        FROM_PROJECT,
      ).nextActions,
    ).toEqual([
      chooseAction(
        'A value of field "T.d" cannot be converted to its new type by the database\'s cast. No migration can be planned for the change. No migration records contract cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc, and `migration plan` starts only from a contract a migration records. Change the value the failure names so the database\'s cast accepts it, then run `{bin} db update`',
      ),
    ]);
  });

  it('points db migrate to the conversion in the failed migration when the conversion left a value the new type cannot hold', () => {
    expect(
      migrateError(
        {
          ...runnerFailed,
          failedTypeChange: { field: 'User.age', by: 'conversion', reason: 'invalidResult' },
          failedMigration: {
            directory: `${PROJECT}/migrations/app/20261012T1041_age`,
            from: FROM,
          },
        },
        FROM_PROJECT,
      ).nextActions,
    ).toEqual([
      editFileAction(
        'The conversion of field "User.age" left a value its new type cannot hold. Fix the conversion in `migrations/app/20261012T1041_age/migration.ts`; then run `node migrations/app/20261012T1041_age/migration.ts`; then run `{bin} db migrate`',
      ),
    ]);
  });

  it('names no migration plan without an origin when the failed migration is unknown', () => {
    expect(
      migrateError(
        { ...runnerFailed, failedTypeChange: { field: 'T.d', by: 'cast', reason: 'noCast' } },
        FROM_PROJECT,
      ).nextActions,
    ).toEqual([
      chooseAction(
        'The database has no cast from the old type of field "T.d" to its new type. Find the migration that changes field "T.d" with `{bin} migration list`; then copy any code you wrote in its migration.ts; then delete its directory; then plan the migration again from the contract it starts from with `--convert T.d`; then add the code you copied to the migration.ts that plan writes, and write the conversion in it; then run that migration.ts with the `node` command `migration plan` prints; then run `{bin} db migrate`',
      ),
    ]);
  });

  it('says whether the conversion failed on a value, left one, or has an error in its expression', () => {
    const advice = (reason: 'value' | 'invalidResult' | 'expressionError') =>
      migrateError(
        {
          ...runnerFailed,
          failedTypeChange: { field: 'User.age', by: 'conversion', reason },
          failedMigration: { directory: `${PROJECT}/migrations/app/20261012T1041_age`, from: FROM },
        },
        { cwd: PROJECT, configPath: 'prisma.config.ts', dbGiven: true },
      ).nextActions;
    expect([advice('value'), advice('invalidResult'), advice('expressionError')]).toEqual([
      [
        editFileAction(
          'The conversion of field "User.age" failed on a value its new type cannot hold. Fix the conversion in `migrations/app/20261012T1041_age/migration.ts`; then run `node migrations/app/20261012T1041_age/migration.ts --config prisma.config.ts`; then run `{bin} db migrate --config prisma.config.ts --db <url>`',
        ),
      ],
      [
        editFileAction(
          'The conversion of field "User.age" left a value its new type cannot hold. Fix the conversion in `migrations/app/20261012T1041_age/migration.ts`; then run `node migrations/app/20261012T1041_age/migration.ts --config prisma.config.ts`; then run `{bin} db migrate --config prisma.config.ts --db <url>`',
        ),
      ],
      [
        editFileAction(
          'The conversion of field "User.age" failed with an error in its expression. Fix the conversion in `migrations/app/20261012T1041_age/migration.ts`; then run `node migrations/app/20261012T1041_age/migration.ts --config prisma.config.ts`; then run `{bin} db migrate --config prisma.config.ts --db <url>`',
        ),
      ],
    ]);
  });

  it('keeps the general advice for any other runner failure', () => {
    expect([
      dbUpdateError({ ...runnerFailed, conflicts: undefined }, FROM_PROJECT).nextActions,
      migrateError(runnerFailed, FROM_PROJECT).nextActions,
    ]).toEqual([
      [
        chooseAction(
          'Do what the message says, or fix what it names, then re-run `{bin} db update`',
        ),
      ],
      [chooseAction('Do what the message says, or fix what it names, then run `{bin} db migrate`')],
    ]);
  });

  it('repeats --config and --db in the general advice', () => {
    const invocation = { cwd: '/work', configPath: 'app/prisma.config.ts', dbGiven: true };
    expect([
      dbUpdateError({ ...runnerFailed, conflicts: undefined }, invocation).nextActions,
      migrateError(runnerFailed, invocation).nextActions,
    ]).toEqual([
      [
        chooseAction(
          'Do what the message says, or fix what it names, then re-run `{bin} db update --config app/prisma.config.ts --db <url>`',
        ),
      ],
      [
        chooseAction(
          'Do what the message says, or fix what it names, then run `{bin} db migrate --config app/prisma.config.ts --db <url>`',
        ),
      ],
    ]);
  });

  it('re-runs db update as the user typed it in the general advice', () => {
    const invocation = { ...FROM_PROJECT, rerunArgs: ['--to', 'production'] };
    expect(
      dbUpdateError({ ...runnerFailed, conflicts: undefined }, invocation).nextActions,
    ).toEqual([
      chooseAction(
        'Do what the message says, or fix what it names, then re-run `{bin} db update --to production`',
      ),
    ]);
  });

  it('re-runs db migrate as the user typed it in the general advice', () => {
    const invocation = { ...FROM_PROJECT, rerunArgs: ['--to', 'production'] };
    expect(migrateError(runnerFailed, invocation).nextActions).toEqual([
      chooseAction(
        'Do what the message says, or fix what it names, then run `{bin} db migrate --to production`',
      ),
    ]);
  });
});

describe('the advice for a failed migration an extension ships', () => {
  it('names no migration plan, which plans only the application space, and points at the extension', () => {
    const error = migrateError(
      {
        ...runnerFailed,
        failedTypeChange: { field: 'T.d', by: 'cast', reason: 'noCast' },
        failedMigration: {
          directory: `${PROJECT}/migrations/pgvector/20261012T1041_install`,
          from: FROM,
          extensionSpaceId: 'pgvector',
        },
      },
      FROM_PROJECT,
    );

    expect(adviceText(error)).not.toContain('migration plan --');
    expect(error.nextActions?.map(({ label }) => label)).toEqual([
      'The failed migration belongs to extension space "pgvector", whose migrations come with the extension and `migration plan` does not plan, so do not edit or plan it again. Do what the message says, or fix what it names, then run `{bin} db migrate`',
      "Or: Ask the extension's author for a version whose migrations apply to this database",
    ]);
  });
});
