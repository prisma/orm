import { describe, expect, it } from 'vitest';
import { chooseAction, editFileAction } from '../../src/utils/next-actions';
import { adviceText } from '../helpers/advice';
import { dbInitError, dbUpdateError, migrateError } from './runner-failure-errors';

const runnerFailed = {
  summary: '3 rows of "Item" hold NULL in "note", so it cannot become required.',
  why: 'Operation alterNullability.setNotNull.Item.note failed during precheck: ensure no NULL values in "note"',
} as const;

const DATABASE = 'a'.repeat(64);
const FROM = 'b'.repeat(64);
const PROJECT = '/work/app';
const FROM_PROJECT = { cwd: PROJECT, configPath: undefined, dbGiven: false };
const failedMigration = { directory: `${PROJECT}/migrations/app/20261012T1200_note`, from: FROM };

describe('the advice for rows a required field has no value for', () => {
  it('on db update, says to set the values, keep the field optional, or plan a backfill from the database contract', () => {
    expect(
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
          ],
          planFrom: DATABASE,
        },
        FROM_PROJECT,
      ).nextActions,
    ).toEqual([
      chooseAction('Set a value in those 3 rows'),
      editFileAction(
        'Or: To keep the field optional, make it optional again in the contract source; then run `{bin} contract emit`; then run `{bin} db update`',
      ),
      chooseAction(
        'Or: Plan it with `{bin} migration plan --from aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --backfill Item.note`; then fill the backfill steps in the migration.ts that plan writes; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `{bin} db migrate`',
      ),
    ]);
  });

  it('on db update --to a ref, re-runs db update to the emitted contract after the contract source change, and says what becomes of the ref', () => {
    const fix = (reason: 'nullValues' | 'newField', refToAdvance: string | undefined) =>
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [{ field: 'Item.note', reason, rows: 3, discriminator: false }],
          planFrom: DATABASE,
        },
        {
          ...FROM_PROJECT,
          rerunArgs:
            refToAdvance === undefined
              ? ['--to', 'production']
              : ['--to', 'production', '--advance-ref', refToAdvance],
          targetRef: 'production',
          ...(refToAdvance === undefined ? {} : { refToAdvance }),
        },
      ).nextActions?.find(({ kind }) => kind === 'edit-file')?.label;
    const advances =
      'That run goes to the emitted contract, not to the one `production` names. Once it succeeds, it moves `production` to the emitted contract';
    const keeps =
      'That run goes to the emitted contract, not to the one `production` names. `production` still names the contract the failed run was going to. To also point it at the emitted contract, add `--advance-ref production` to that run';
    expect([
      fix('nullValues', 'production'),
      fix('newField', 'production'),
      fix('nullValues', undefined),
    ]).toEqual([
      `Or: To keep the field optional, make it optional again in the contract source; then run \`{bin} contract emit\`; then run \`{bin} db update --advance-ref production\`. ${advances}`,
      `Or: Make the field optional in the contract source; then run \`{bin} contract emit\`; then run \`{bin} db update --advance-ref production\`. ${advances}`,
      `Or: To keep the field optional, make it optional again in the contract source; then run \`{bin} contract emit\`; then run \`{bin} db update\`. ${keeps}`,
    ]);
  });

  it('on db update, names a backfill for every field of the plan that needs one, each once', () => {
    expect(
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: 'My Model.code', reason: 'newField', rows: 3, discriminator: false },
            { field: 'My Model.role', reason: 'newField', rows: 3, discriminator: false },
            { field: 'My Model.code', reason: 'newField', rows: 3, discriminator: false },
            { field: undefined, reason: 'nullValues', rows: 3, discriminator: false },
          ],
          planFrom: DATABASE,
        },
        FROM_PROJECT,
      ).nextActions,
    ).toEqual([
      chooseAction(
        "Plan it with `{bin} migration plan --from aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --backfill 'My Model.code' --backfill 'My Model.role'`; then fill the backfill steps in the migration.ts that plan writes; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `{bin} db migrate`",
      ),
      editFileAction(
        'Or: Make the fields optional in the contract source; then run `{bin} contract emit`; then run `{bin} db update`',
      ),
    ]);
  });

  it('suggests no backfill when the contract names no field', () => {
    expect([
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: undefined, reason: 'nullValues', rows: 3, discriminator: false },
          ],
        },
        FROM_PROJECT,
      ).nextActions,
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: undefined, reason: 'newField', rows: 3, discriminator: false },
          ],
        },
        FROM_PROJECT,
      ).nextActions,
    ]).toEqual([
      [
        chooseAction('Set a value in those 3 rows'),
        editFileAction(
          'Or: To keep the field optional, make it optional again in the contract source; then run `{bin} contract emit`; then run `{bin} db update`',
        ),
      ],
      [
        editFileAction(
          'Make the field optional in the contract source; then run `{bin} contract emit`; then run `{bin} db update`',
        ),
      ],
    ]);
  });

  it('on db init, says to initialize with the field optional and make it required with db update', () => {
    expect(
      dbInitError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: 'Item.code', reason: 'newField', rows: 3, discriminator: false },
          ],
        },
        FROM_PROJECT,
      ).nextActions,
    ).toEqual([
      editFileAction(
        'Make field "Item.code" optional in the contract source; then run `{bin} contract emit` and `{bin} db init`; then make it required again in the contract source; then run `{bin} contract emit`; then run `{bin} db update`, which says how to give the rows a value',
      ),
    ]);
  });

  it('on db init with --advance-ref, repeats the flag on both db init and db update', () => {
    expect(
      dbInitError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: 'Item.code', reason: 'newField', rows: 3, discriminator: false },
          ],
        },
        { ...FROM_PROJECT, rerunArgs: ['--advance-ref', 'staging'] },
      ).nextActions,
    ).toEqual([
      editFileAction(
        'Make field "Item.code" optional in the contract source; then run `{bin} contract emit` and `{bin} db init --advance-ref staging`; then make it required again in the contract source; then run `{bin} contract emit`; then run `{bin} db update --advance-ref staging`, which says how to give the rows a value',
      ),
    ]);
  });

  it('when --to named a migration and not a ref, says the re-run goes to the emitted contract and not to that --to, on db update and db migrate', () => {
    const toMigration = {
      ...FROM_PROJECT,
      rerunArgs: ['--to', '20261012T1200_note'],
      targetArgument: '20261012T1200_note',
    };
    const notThatTo =
      'That run goes to the emitted contract, not to the one `--to 20261012T1200_note` names';
    const eachNotThatTo =
      'Each of these runs goes to the emitted contract, not to the one `--to 20261012T1200_note` names';
    const update = dbUpdateError(
      {
        ...runnerFailed,
        conflicts: undefined,
        rowsWithoutValue: [
          { field: 'Item.note', reason: 'newField', rows: 3, discriminator: false },
        ],
        planFrom: DATABASE,
      },
      toMigration,
    ).nextActions?.find(({ kind }) => kind === 'edit-file')?.label;
    const migrate = migrateError(
      {
        ...runnerFailed,
        rowsWithoutValue: [
          { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
        ],
        failedMigration,
      },
      toMigration,
    ).nextActions?.at(-1)?.label;
    expect([update, migrate]).toEqual([
      `Or: Make the field optional in the contract source; then run \`{bin} contract emit\`; then run \`{bin} db update\`. ${notThatTo}`,
      `Or: To keep the field optional, make it optional again in the contract source; then run \`{bin} contract emit\`; then copy any code you wrote in the migration.ts of \`migrations/app/20261012T1200_note\`; then delete \`migrations/app/20261012T1200_note\`; then plan the migration again with \`{bin} migration plan --from ${FROM} --name note\`, adding any other statements you planned the migration with. If that plan writes a migration, add the code you copied to the migration.ts that plan writes; then run that migration.ts with the \`node\` command \`migration plan\` prints; then run \`{bin} db migrate\`. If it writes none (it prints \`No changes detected\` or \`No changes to plan\`) and you copied no code, run \`{bin} db migrate\`. If it writes none and you copied code, a migration for that code would start and end at the same contract, and \`db migrate\` runs such a migration only when the ref it goes to requires an invariant the migration provides, which a data transform on this database cannot provide. So run \`{bin} db migrate\`; then run that code's statements against the database yourself, with the database's own client. Each of these runs also applies any migration the failed run left unapplied. ${eachNotThatTo}`,
    ]);
  });

  it("on db update --to a ref with --permit-policy-change, records the ref's policies with db update", () => {
    const label = dbUpdateError(
      {
        ...runnerFailed,
        conflicts: undefined,
        rowsWithoutValue: [
          { field: 'Item.note', reason: 'newField', rows: 3, discriminator: false },
        ],
        planFrom: DATABASE,
      },
      {
        ...FROM_PROJECT,
        rerunArgs: ['--to', 'production', '--permit-policy-change'],
        targetArgument: 'production',
        targetRef: 'production',
      },
    ).nextActions?.find(({ kind }) => kind === 'edit-file')?.label;
    expect(
      label?.endsWith(
        ". That run records none of `production`'s policies. Once `production` names the emitted contract, run `{bin} db update --to production --permit-policy-change` to record them",
      ),
    ).toBe(true);
  });

  it('on db update, prints no migration plan when no plan can start where the database is', () => {
    expect(
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'newField', rows: 3, discriminator: false },
          ],
        },
        { cwd: '/work', configPath: undefined, dbGiven: false },
      ).nextActions,
    ).toEqual([
      editFileAction(
        'No migration can be planned to backfill those rows. No migration records contract cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc, and `migration plan` starts only from a contract a migration records. Make the field optional in the contract source; then run `{bin} contract emit`; then run `{bin} db update`',
      ),
    ]);
  });

  it('on db update, says why no migration can be planned before the ways out for rows that hold NULL', () => {
    expect(
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
          ],
        },
        FROM_PROJECT,
      ).nextActions,
    ).toEqual([
      chooseAction(
        'No migration can be planned to backfill those rows. No migration records contract cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc, and `migration plan` starts only from a contract a migration records. Set a value in those 3 rows',
      ),
      editFileAction(
        'Or: To keep the field optional, make it optional again in the contract source; then run `{bin} contract emit`; then run `{bin} db update`',
      ),
    ]);
  });

  it('on db update and db init with --config, repeats it in every command', () => {
    const withConfig = { cwd: '/work', configPath: 'app/prisma.config.ts', dbGiven: false };
    expect([
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'newField', rows: 3, discriminator: false },
          ],
          planFrom: 'db',
        },
        withConfig,
      ).nextActions,
      dbInitError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
          ],
        },
        withConfig,
      ).nextActions,
    ]).toEqual([
      [
        chooseAction(
          'Plan it with `{bin} migration plan --from db --backfill Item.note --config app/prisma.config.ts`; then fill the backfill steps in the migration.ts that plan writes; then run the migration.ts that plan writes with `node <migration directory>/migration.ts --config app/prisma.config.ts`; then run `{bin} db migrate --config app/prisma.config.ts`',
        ),
        editFileAction(
          'Or: Make the field optional in the contract source; then run `{bin} contract emit --config app/prisma.config.ts`; then run `{bin} db update --config app/prisma.config.ts`',
        ),
      ],
      [
        editFileAction(
          'Make field "Item.note" optional in the contract source; then run `{bin} contract emit --config app/prisma.config.ts` and `{bin} db init --config app/prisma.config.ts`; then make it required again in the contract source; then run `{bin} contract emit --config app/prisma.config.ts`; then run `{bin} db update --config app/prisma.config.ts`, which says how to give the rows a value',
        ),
      ],
    ]);
  });

  it('with --db, repeats it as a placeholder in every command that connects, so the advice applies to the same database', () => {
    const withDb = { cwd: '/work', configPath: 'app/prisma.config.ts', dbGiven: true };
    expect([
      migrateError(
        {
          ...runnerFailed,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'backfillMissedRows', rows: 3, discriminator: false },
          ],
        },
        withDb,
      ).nextActions,
      migrateError(runnerFailed, withDb).nextActions,
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'newField', rows: 3, discriminator: false },
          ],
          planFrom: 'db',
        },
        withDb,
      ).nextActions,
    ]).toEqual([
      [
        editFileAction(
          'The backfill step of field "Item.note" left those rows without a value. Make its run fill every row in the migration.ts of the failed migration; then run that file with node; then run `{bin} db migrate --config app/prisma.config.ts --db <url>`',
        ),
      ],
      [
        chooseAction(
          'Do what the message says, or fix what it names, then run `{bin} db migrate --config app/prisma.config.ts --db <url>`',
        ),
      ],
      [
        chooseAction(
          'Plan it with `{bin} migration plan --from db --backfill Item.note --config app/prisma.config.ts`; then fill the backfill steps in the migration.ts that plan writes; then run the migration.ts that plan writes with `node <migration directory>/migration.ts --config app/prisma.config.ts`; then run `{bin} db migrate --config app/prisma.config.ts --db <url>`',
        ),
        editFileAction(
          'Or: Make the field optional in the contract source; then run `{bin} contract emit --config app/prisma.config.ts`; then run `{bin} db update --config app/prisma.config.ts --db <url>`',
        ),
      ],
    ]);
  });

  it('offers no optional field for a discriminator, which the contract cannot make optional, on db update and db migrate', () => {
    const rowsWithoutValue = [
      { field: 'Task.type', reason: 'newField', rows: 3, discriminator: true },
    ] as const;
    expect([
      dbUpdateError(
        { ...runnerFailed, conflicts: undefined, rowsWithoutValue, planFrom: DATABASE },
        FROM_PROJECT,
      ).nextActions?.map(({ label }) => label),
      migrateError({ ...runnerFailed, rowsWithoutValue, failedMigration }, FROM_PROJECT).nextActions
        ?.length,
    ]).toEqual([
      [
        `Plan it with \`{bin} migration plan --from ${DATABASE} --backfill Task.type\`; then fill the backfill steps in the migration.ts that plan writes; then run the migration.ts that plan writes with \`node <migration directory>/migration.ts\`; then run \`{bin} db migrate\``,
      ],
      1,
    ]);
  });

  it('names only the fields that are not discriminators when it offers to make fields optional', () => {
    const rowsWithoutValue = [
      { field: 'Task.type', reason: 'newField', rows: 3, discriminator: true },
      { field: 'Task.dueAt', reason: 'newField', rows: 3, discriminator: false },
    ] as const;
    expect([
      dbUpdateError(
        { ...runnerFailed, conflicts: undefined, rowsWithoutValue, planFrom: DATABASE },
        FROM_PROJECT,
      ).nextActions,
      migrateError({ ...runnerFailed, rowsWithoutValue, failedMigration }, FROM_PROJECT)
        .nextActions,
      migrateError({ ...runnerFailed, rowsWithoutValue }, FROM_PROJECT).nextActions,
    ]).toEqual([
      [
        chooseAction(
          'Plan it with `{bin} migration plan --from aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --backfill Task.type --backfill Task.dueAt`; then fill the backfill steps in the migration.ts that plan writes; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `{bin} db migrate`',
        ),
        editFileAction(
          'Or: Make field "Task.dueAt" optional in the contract source; then run `{bin} contract emit`; then run `{bin} db update`',
        ),
      ],
      [
        chooseAction(
          'To keep the fields required, copy any code you wrote in the migration.ts of `migrations/app/20261012T1200_note`; then delete `migrations/app/20261012T1200_note`; then plan the migration again with `{bin} migration plan --from bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb --name note --backfill Task.type --backfill Task.dueAt`, adding any other statements you planned the migration with; then add the code you copied to the migration.ts that plan writes, and fill in the rest of it; then run that migration.ts with the `node` command `migration plan` prints; then run `{bin} db migrate`',
        ),
        editFileAction(
          'Or: Make field "Task.dueAt" optional in the contract source; then run `{bin} contract emit`; then plan the failed migration again',
        ),
      ],
      [
        editFileAction(
          'Make field "Task.dueAt" optional in the contract source; then run `{bin} contract emit`; then plan the failed migration again',
        ),
      ],
    ]);
  });

  it('never mentions schema drift', () => {
    expect(
      adviceText(
        dbUpdateError(
          {
            ...runnerFailed,
            conflicts: undefined,
            rowsWithoutValue: [
              { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
            ],
          },
          FROM_PROJECT,
        ),
      ),
    ).not.toContain('drift');
  });

  it('wins over the precheck advice when the failed precheck is the one that found the rows, on every command', () => {
    const rows = {
      ...runnerFailed,
      rowsWithoutValue: [
        { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
      ],
      planFrom: DATABASE,
      failedMigration,
    } as const;
    const withPrecheck = {
      ...rows,
      failedPrecheck: {
        operationId: 'alterNullability.setNotNull.Item.note',
        description: 'ensure no NULL values in "note"',
        planStartsFromSignature: true,
      },
    };
    expect(
      [dbInitError, dbUpdateError, migrateError].map(
        (error) => error(withPrecheck, FROM_PROJECT).nextActions,
      ),
    ).toEqual(
      [dbInitError, dbUpdateError, migrateError].map(
        (error) => error(rows, FROM_PROJECT).nextActions,
      ),
    );
  });

  it('says "that row" when one row has no value', () => {
    const rowsWithoutValue = [
      { field: 'Item.note', reason: 'nullValues', rows: 1, discriminator: false },
    ] as const;
    expect([
      dbUpdateError(
        { ...runnerFailed, conflicts: undefined, rowsWithoutValue, planFrom: DATABASE },
        FROM_PROJECT,
      ).nextActions?.[0]?.label,
      migrateError({ ...runnerFailed, rowsWithoutValue }, FROM_PROJECT).nextActions?.[0]?.label,
    ]).toEqual(['Set a value in that row', 'Set a value in that row; then run `{bin} db migrate`']);
  });
});
