import { describe, expect, it } from 'vitest';
import { NOT_RECORDED_REASON } from './plan-origins';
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
      ).fix,
    ).toBe(
      `Set a value in those 3 rows. Or: Keep the field optional: make it optional in the contract source again, run \`{bin} contract emit\`, and run \`{bin} db update\` again. Or: Plan it with \`{bin} migration plan --from ${DATABASE} --backfill Item.note\`, fill the backfill steps in the migration.ts it writes, run \`node <migration directory>/migration.ts\` for the directory it writes, and apply it with \`{bin} db migrate\`.`,
    );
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
      'which goes to the emitted contract and not to the one `production` names, and then moves `production` to the emitted contract';
    const keeps =
      "which goes to the emitted contract and not to the one `production` names; `production` keeps naming the contract the run was going to, so if it should name the emitted contract, run `{bin} migration ref set production <contract>` with the emitted contract's hash";
    expect([
      fix('nullValues', 'production'),
      fix('newField', 'production'),
      fix('nullValues', undefined),
    ]).toEqual([
      `Keep the field optional: make it optional in the contract source again, run \`{bin} contract emit\`, and run \`{bin} db update --advance-ref production\` again, ${advances}`,
      `Make the field optional in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update --advance-ref production\` again, ${advances}`,
      `Keep the field optional: make it optional in the contract source again, run \`{bin} contract emit\`, and run \`{bin} db update\` again, ${keeps}`,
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
      ).fix,
    ).toBe(
      `Plan it with \`{bin} migration plan --from ${DATABASE} --backfill 'My Model.code' --backfill 'My Model.role'\`, fill the backfill steps in the migration.ts it writes, run \`node <migration directory>/migration.ts\` for the directory it writes, and apply it with \`{bin} db migrate\`. Or: Make the fields optional in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update\` again.`,
    );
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
      ).fix,
      dbUpdateError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: undefined, reason: 'newField', rows: 3, discriminator: false },
          ],
        },
        FROM_PROJECT,
      ).fix,
    ]).toEqual([
      'Set a value in those 3 rows. Or: Keep the field optional: make it optional in the contract source again, run `{bin} contract emit`, and run `{bin} db update` again.',
      'Make the field optional in the contract source, run `{bin} contract emit`, and run `{bin} db update` again.',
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
      ).fix,
    ).toBe(
      'Make field "Item.code" optional in the contract source, run `{bin} contract emit` and `{bin} db init`, then make it required again in the contract source, run `{bin} contract emit`, and run `{bin} db update`, which says how to give the rows a value.',
    );
  });

  it('on db migrate, keeps the statements of the failed migration and adds a backfill for every field that needs one', () => {
    const rowsWithoutValue = [
      { field: 'Item.role', reason: 'newField', rows: 3, discriminator: false },
      { field: 'Item.code', reason: 'newField', rows: 3, discriminator: false },
    ] as const;
    const replan = `\`migrations/app/20261012T1200_note\` (copy any code you wrote in its migration.ts first), plan it again with \`{bin} migration plan --from ${FROM} --name note --backfill Item.role --backfill Item.code\`, adding any other statements you planned it with, fill in the migration.ts it writes, run that migration.ts with the \`node\` command \`migration plan\` prints, and run \`{bin} db migrate\``;
    expect([
      migrateError({ ...runnerFailed, rowsWithoutValue, failedMigration }, FROM_PROJECT).fix,
      migrateError(
        {
          ...runnerFailed,
          rowsWithoutValue: [
            { field: 'Item.role', reason: 'nullValues', rows: 3, discriminator: false },
            rowsWithoutValue[1],
          ],
          failedMigration,
        },
        FROM_PROJECT,
      ).fix,
    ]).toEqual([
      `To keep the fields required, delete ${replan}. Or: Make the fields optional in the contract source, run \`{bin} contract emit\`, and plan it again.`,
      `The migration also adds a required field the existing rows have no value for, so setting values is not enough. Delete ${replan}.`,
    ]);
    expect(
      migrateError(
        {
          ...runnerFailed,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
            { field: 'Item.nick', reason: 'nullValues', rows: 3, discriminator: false },
          ],
        },
        FROM_PROJECT,
      ).fix,
    ).toBe(
      'Set a value in the rows that hold NULL in each of "Item.note", "Item.nick" and re-run `{bin} db migrate`. Or: Keep those fields optional in the contract source, run `{bin} contract emit`, and plan the migration again.',
    );
  });

  it('on db migrate, offers keeping a field with NULL rows optional, as db update does', () => {
    expect(
      migrateError(
        {
          ...runnerFailed,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
          ],
          failedMigration,
        },
        FROM_PROJECT,
      ).fix,
    ).toBe(
      `Set a value in those 3 rows and re-run \`{bin} db migrate\`. Or: Delete \`migrations/app/20261012T1200_note\` (copy any code you wrote in its migration.ts first), plan it again with \`{bin} migration plan --from ${FROM} --name note --backfill Item.note\`, adding any other statements you planned it with, fill in the migration.ts it writes, run that migration.ts with the \`node\` command \`migration plan\` prints, and run \`{bin} db migrate\`. Or: Keep the field optional: make it optional in the contract source again, run \`{bin} contract emit\`, delete \`migrations/app/20261012T1200_note\` (copy any code you wrote in its migration.ts first), and plan it again with \`{bin} migration plan --from ${FROM} --name note\`, adding any other statements you planned it with. If it writes no migration, which it says with \`No changes detected\` or \`No changes to plan\`, no new migration is needed: run \`{bin} db migrate\`, which applies the migrations the database still lacks. Otherwise put back any code you copied, run that migration.ts with the \`node\` command \`migration plan\` prints, and apply it with \`{bin} db migrate\`.`,
    );
  });

  it('on db migrate --to a ref, keeping the field optional applies to the emitted contract and says what becomes of the ref', () => {
    const keep = (refToAdvance: string | undefined) =>
      migrateError(
        {
          ...runnerFailed,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
          ],
          failedMigration,
        },
        {
          ...FROM_PROJECT,
          rerunArgs: ['--to', 'production'],
          targetRef: 'production',
          ...(refToAdvance === undefined ? {} : { refToAdvance }),
        },
      ).nextActions?.at(-1)?.label;
    expect([keep(undefined), keep('production')]).toEqual([
      `Keep the field optional: make it optional in the contract source again, run \`{bin} contract emit\`, delete \`migrations/app/20261012T1200_note\` (copy any code you wrote in its migration.ts first), and plan it again with \`{bin} migration plan --from ${FROM} --name note\`, adding any other statements you planned it with. If it writes no migration, which it says with \`No changes detected\` or \`No changes to plan\`, no new migration is needed: run \`{bin} db migrate\`, which applies the migrations the database still lacks. It goes to the emitted contract and not to the one \`production\` names; \`production\` keeps naming the contract the run was going to, so if it should name the emitted contract, run \`{bin} migration ref set production <contract>\` with the emitted contract's hash. Otherwise put back any code you copied, run that migration.ts with the \`node\` command \`migration plan\` prints, and apply it with \`{bin} db migrate\`, which goes to the new migration's contract and not to the one \`production\` names; \`production\` keeps naming the contract the run was going to, so if it should name the new one, run \`{bin} migration ref set production <contract>\` with the contract the new migration ends at`,
      `Keep the field optional: make it optional in the contract source again, run \`{bin} contract emit\`, delete \`migrations/app/20261012T1200_note\` (copy any code you wrote in its migration.ts first), and plan it again with \`{bin} migration plan --from ${FROM} --name note\`, adding any other statements you planned it with. If it writes no migration, which it says with \`No changes detected\` or \`No changes to plan\`, no new migration is needed: run \`{bin} db migrate\`, which applies the migrations the database still lacks. It goes to the emitted contract and not to the one \`production\` names, and then moves \`production\` to the emitted contract. Otherwise put back any code you copied, run that migration.ts with the \`node\` command \`migration plan\` prints, and apply it with \`{bin} db migrate\`, which goes to the new migration's contract and not to the one \`production\` names, and then moves \`production\` to the new migration's contract`,
    ]);
  });

  it('when --to named a migration and not a ref, says the re-run goes to the emitted contract and not to that --to, on db update and db migrate', () => {
    const toMigration = {
      ...FROM_PROJECT,
      rerunArgs: ['--to', '20261012T1200_note'],
      targetArgument: '20261012T1200_note',
    };
    const notThatTo = 'and not to the one `--to 20261012T1200_note` names';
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
      `Make the field optional in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update\` again, which goes to the emitted contract ${notThatTo}`,
      `Keep the field optional: make it optional in the contract source again, run \`{bin} contract emit\`, delete \`migrations/app/20261012T1200_note\` (copy any code you wrote in its migration.ts first), and plan it again with \`{bin} migration plan --from ${FROM} --name note\`, adding any other statements you planned it with. If it writes no migration, which it says with \`No changes detected\` or \`No changes to plan\`, no new migration is needed: run \`{bin} db migrate\`, which applies the migrations the database still lacks. It goes to the emitted contract ${notThatTo}. Otherwise put back any code you copied, run that migration.ts with the \`node\` command \`migration plan\` prints, and apply it with \`{bin} db migrate\`, which goes to the new migration's contract ${notThatTo}`,
    ]);
  });

  it("on db migrate --to a ref with --permit-policy-change, says the run to the emitted contract records none of the ref's policies", () => {
    const label = migrateError(
      {
        ...runnerFailed,
        rowsWithoutValue: [
          { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
        ],
        failedMigration,
      },
      {
        ...FROM_PROJECT,
        rerunArgs: ['--to', 'production', '--permit-policy-change'],
        targetArgument: 'production',
        targetRef: 'production',
        refToAdvance: 'production',
      },
    ).nextActions?.at(-1)?.label;
    expect(
      label?.endsWith(
        "and apply it with `{bin} db migrate`, which goes to the new migration's contract and not to the one `production` names, and then moves `production` to the new migration's contract; the run records none of `production`'s policies, so once `production` names the new one, run `{bin} db migrate --to production --permit-policy-change` to record them",
      ),
    ).toBe(true);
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
        "; the run records none of `production`'s policies, so once `production` names the emitted contract, run `{bin} db update --to production --permit-policy-change` to record them",
      ),
    ).toBe(true);
  });

  it('on db migrate, gives each way out its own next action', () => {
    const error = migrateError(
      {
        ...runnerFailed,
        rowsWithoutValue: [
          { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
        ],
        failedMigration,
      },
      FROM_PROJECT,
    );
    expect(error.nextActions?.map(({ kind, command }) => ({ kind, command }))).toEqual([
      { kind: 'user-choice', command: undefined },
      { kind: 'user-choice', command: undefined },
      { kind: 'edit-file', command: undefined },
    ]);
    expect(error.nextActions?.[0]?.label).toBe(
      'Set a value in those 3 rows and re-run `{bin} db migrate`',
    );
  });

  it('never says a migration is planned again with "its other statements", which the CLI does not store', () => {
    const fixes = (
      [
        [{ field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false }],
        [{ field: 'Item.code', reason: 'newField', rows: 3, discriminator: false }],
        [
          { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
          { field: 'Item.code', reason: 'newField', rows: 3, discriminator: false },
        ],
      ] as const
    ).map(
      (rowsWithoutValue) =>
        migrateError({ ...runnerFailed, rowsWithoutValue, failedMigration }, FROM_PROJECT).fix,
    );
    expect(fixes.filter((fix) => fix?.includes('its other statements'))).toEqual([]);
  });

  it('on db migrate from another directory with --config, prints every path and command so it works from there', () => {
    expect(
      migrateError(
        {
          ...runnerFailed,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
          ],
          failedMigration,
        },
        { cwd: '/work', configPath: 'app/prisma.config.ts', dbGiven: false },
      ).fix,
    ).toBe(
      `Set a value in those 3 rows and re-run \`{bin} db migrate --config app/prisma.config.ts\`. Or: Delete \`app/migrations/app/20261012T1200_note\` (copy any code you wrote in its migration.ts first), plan it again with \`{bin} migration plan --from ${FROM} --name note --backfill Item.note --config app/prisma.config.ts\`, adding any other statements you planned it with, fill in the migration.ts it writes, run that migration.ts with the \`node\` command \`migration plan\` prints, and run \`{bin} db migrate --config app/prisma.config.ts\`. Or: Keep the field optional: make it optional in the contract source again, run \`{bin} contract emit --config app/prisma.config.ts\`, delete \`app/migrations/app/20261012T1200_note\` (copy any code you wrote in its migration.ts first), and plan it again with \`{bin} migration plan --from ${FROM} --name note --config app/prisma.config.ts\`, adding any other statements you planned it with. If it writes no migration, which it says with \`No changes detected\` or \`No changes to plan\`, no new migration is needed: run \`{bin} db migrate --config app/prisma.config.ts\`, which applies the migrations the database still lacks. Otherwise put back any code you copied, run that migration.ts with the \`node\` command \`migration plan\` prints, and apply it with \`{bin} db migrate --config app/prisma.config.ts\`.`,
    );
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
      ).fix,
    ).toContain(`No migration can be planned to backfill those rows. ${NOT_RECORDED_REASON}`);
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
      ).fix,
      dbInitError(
        {
          ...runnerFailed,
          conflicts: undefined,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'nullValues', rows: 3, discriminator: false },
          ],
        },
        withConfig,
      ).fix,
    ]).toEqual([
      'Plan it with `{bin} migration plan --from db --backfill Item.note --config app/prisma.config.ts`, fill the backfill steps in the migration.ts it writes, run `node <migration directory>/migration.ts --config app/prisma.config.ts` for the directory it writes, and apply it with `{bin} db migrate --config app/prisma.config.ts`. Or: Make the field optional in the contract source, run `{bin} contract emit --config app/prisma.config.ts`, and run `{bin} db update --config app/prisma.config.ts` again.',
      'Make field "Item.note" optional in the contract source, run `{bin} contract emit --config app/prisma.config.ts` and `{bin} db init --config app/prisma.config.ts`, then make it required again in the contract source, run `{bin} contract emit --config app/prisma.config.ts`, and run `{bin} db update --config app/prisma.config.ts`, which says how to give the rows a value.',
    ]);
  });

  it('on db migrate, says the backfill step left the rows without a value and to fix the step, not to plan again', () => {
    const advice = (failed: typeof failedMigration | undefined) =>
      migrateError(
        {
          ...runnerFailed,
          rowsWithoutValue: [
            { field: 'Item.note', reason: 'backfillMissedRows', rows: 3, discriminator: false },
          ],
          ...(failed === undefined ? {} : { failedMigration: failed }),
        },
        { cwd: '/work', configPath: 'app/prisma.config.ts', dbGiven: false },
      ).fix;
    expect([advice(failedMigration), advice(undefined)]).toEqual([
      'The backfill step of field "Item.note" left those rows without a value. Make its run fill every row in `app/migrations/app/20261012T1200_note/migration.ts`, run `node app/migrations/app/20261012T1200_note/migration.ts --config app/prisma.config.ts`, and re-run `{bin} db migrate --config app/prisma.config.ts`.',
      'The backfill step of field "Item.note" left those rows without a value. Make its run fill every row in the migration.ts of the failed migration, run that file with node, and re-run `{bin} db migrate --config app/prisma.config.ts`.',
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
      ).fix,
      migrateError(runnerFailed, withDb).fix,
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
      ).fix,
    ]).toEqual([
      'The backfill step of field "Item.note" left those rows without a value. Make its run fill every row in the migration.ts of the failed migration, run that file with node, and re-run `{bin} db migrate --config app/prisma.config.ts --db <url>`.',
      'Resolve the cause the failure names, then re-run `{bin} db migrate --config app/prisma.config.ts --db <url>`.',
      'Plan it with `{bin} migration plan --from db --backfill Item.note --config app/prisma.config.ts`, fill the backfill steps in the migration.ts it writes, run `node <migration directory>/migration.ts --config app/prisma.config.ts` for the directory it writes, and apply it with `{bin} db migrate --config app/prisma.config.ts --db <url>`. Or: Make the field optional in the contract source, run `{bin} contract emit --config app/prisma.config.ts`, and run `{bin} db update --config app/prisma.config.ts --db <url>` again.',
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
        `Plan it with \`{bin} migration plan --from ${DATABASE} --backfill Task.type\`, fill the backfill steps in the migration.ts it writes, run \`node <migration directory>/migration.ts\` for the directory it writes, and apply it with \`{bin} db migrate\``,
      ],
      1,
    ]);
  });

  it('names only the fields that are not discriminators when it offers to make fields optional', () => {
    const rowsWithoutValue = [
      { field: 'Task.type', reason: 'newField', rows: 3, discriminator: true },
      { field: 'Task.dueAt', reason: 'newField', rows: 3, discriminator: false },
    ] as const;
    const replan = `\`migrations/app/20261012T1200_note\` (copy any code you wrote in its migration.ts first), plan it again with \`{bin} migration plan --from ${FROM} --name note --backfill Task.type --backfill Task.dueAt\`, adding any other statements you planned it with, fill in the migration.ts it writes, run that migration.ts with the \`node\` command \`migration plan\` prints, and run \`{bin} db migrate\``;
    expect([
      dbUpdateError(
        { ...runnerFailed, conflicts: undefined, rowsWithoutValue, planFrom: DATABASE },
        FROM_PROJECT,
      ).fix,
      migrateError({ ...runnerFailed, rowsWithoutValue, failedMigration }, FROM_PROJECT).fix,
      migrateError({ ...runnerFailed, rowsWithoutValue }, FROM_PROJECT).fix,
    ]).toEqual([
      `Plan it with \`{bin} migration plan --from ${DATABASE} --backfill Task.type --backfill Task.dueAt\`, fill the backfill steps in the migration.ts it writes, run \`node <migration directory>/migration.ts\` for the directory it writes, and apply it with \`{bin} db migrate\`. Or: Make field "Task.dueAt" optional in the contract source, run \`{bin} contract emit\`, and run \`{bin} db update\` again.`,
      `To keep the fields required, delete ${replan}. Or: Make field "Task.dueAt" optional in the contract source, run \`{bin} contract emit\`, and plan it again.`,
      'Make field "Task.dueAt" optional in the contract source, run `{bin} contract emit`, and plan the migration again.',
    ]);
  });

  it('on db migrate with no failed migration found, offers no optional field when the only field is a discriminator', () => {
    expect(
      migrateError(
        {
          ...runnerFailed,
          rowsWithoutValue: [
            { field: 'Task.type', reason: 'newField', rows: 3, discriminator: true },
          ],
        },
        FROM_PROJECT,
      ).fix,
    ).toBe('Resolve the cause the failure names, then re-run `{bin} db migrate`.');
  });

  it('never mentions schema drift', () => {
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
      ).fix,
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
        (error) => error(withPrecheck, FROM_PROJECT).fix,
      ),
    ).toEqual(
      [dbInitError, dbUpdateError, migrateError].map((error) => error(rows, FROM_PROJECT).fix),
    );
  });

  it('says "that row" when one row has no value', () => {
    const rowsWithoutValue = [
      { field: 'Item.note', reason: 'nullValues', rows: 1, discriminator: false },
    ] as const;
    expect([
      dbUpdateError({ ...runnerFailed, conflicts: undefined, rowsWithoutValue }, FROM_PROJECT)
        .nextActions?.[0]?.label,
      migrateError({ ...runnerFailed, rowsWithoutValue }, FROM_PROJECT).nextActions?.[0]?.label,
    ]).toEqual([
      'Set a value in that row',
      'Set a value in that row and re-run `{bin} db migrate`',
    ]);
  });
});
