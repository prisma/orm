import { describe, expect, it } from 'vitest';
import { chooseAction, editFileAction } from '../../src/utils/next-actions';
import { adviceText } from '../helpers/advice';
import { migrateError } from './runner-failure-errors';

const runnerFailed = {
  summary: '3 rows of "Item" hold NULL in "note", so it cannot become required.',
  why: 'Operation alterNullability.setNotNull.Item.note failed during precheck: ensure no NULL values in "note"',
} as const;

const FROM = 'b'.repeat(64);
const PROJECT = '/work/app';
const FROM_PROJECT = { cwd: PROJECT, configPath: undefined, dbGiven: false };
const failedMigration = { directory: `${PROJECT}/migrations/app/20261012T1200_note`, from: FROM };

describe('the db migrate advice for rows a required field has no value for', () => {
  it('on db migrate, keeps the statements of the failed migration and adds a backfill for every field that needs one', () => {
    const rowsWithoutValue = [
      { field: 'Item.role', reason: 'newField', rows: 3, discriminator: false },
      { field: 'Item.code', reason: 'newField', rows: 3, discriminator: false },
    ] as const;
    expect([
      migrateError({ ...runnerFailed, rowsWithoutValue, failedMigration }, FROM_PROJECT)
        .nextActions,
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
      ).nextActions,
    ]).toEqual([
      [
        chooseAction(
          'To keep the fields required, copy any code you wrote in the migration.ts of `migrations/app/20261012T1200_note`; then delete `migrations/app/20261012T1200_note`; then plan the migration again with `{bin} migration plan --from bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb --name note --backfill Item.role --backfill Item.code`, adding any other statements you planned the migration with; then add the code you copied to the migration.ts that plan writes, and fill in the rest of it; then run that migration.ts with the `node` command `migration plan` prints; then run `{bin} db migrate`',
        ),
        editFileAction(
          'Or: Make the fields optional in the contract source; then run `{bin} contract emit`; then plan the failed migration again',
        ),
      ],
      [
        chooseAction(
          'The migration also adds a required field the existing rows have no value for, so setting values is not enough. Copy any code you wrote in the migration.ts of `migrations/app/20261012T1200_note`; then delete `migrations/app/20261012T1200_note`; then plan the migration again with `{bin} migration plan --from bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb --name note --backfill Item.role --backfill Item.code`, adding any other statements you planned the migration with; then add the code you copied to the migration.ts that plan writes, and fill in the rest of it; then run that migration.ts with the `node` command `migration plan` prints; then run `{bin} db migrate`',
        ),
      ],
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
      ).nextActions,
    ).toEqual([
      chooseAction(
        'Set a value in the rows that hold NULL in each of "Item.note", "Item.nick"; then run `{bin} db migrate`',
      ),
      editFileAction(
        'Or: To keep those fields optional, make them optional again in the contract source; then run `{bin} contract emit`; then plan the failed migration again',
      ),
    ]);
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
      ).nextActions,
    ).toEqual([
      chooseAction('Set a value in those 3 rows; then run `{bin} db migrate`'),
      chooseAction(
        'Or: Copy any code you wrote in the migration.ts of `migrations/app/20261012T1200_note`; then delete `migrations/app/20261012T1200_note`; then plan the migration again with `{bin} migration plan --from bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb --name note --backfill Item.note`, adding any other statements you planned the migration with; then add the code you copied to the migration.ts that plan writes, and fill in the rest of it; then run that migration.ts with the `node` command `migration plan` prints; then run `{bin} db migrate`',
      ),
      editFileAction(
        "Or: To keep the field optional, make it optional again in the contract source; then run `{bin} contract emit`; then copy any code you wrote in the migration.ts of `migrations/app/20261012T1200_note`; then delete `migrations/app/20261012T1200_note`; then plan the migration again with `{bin} migration plan --from bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb --name note`, adding any other statements you planned the migration with. If that plan writes a migration, add the code you copied to the migration.ts that plan writes; then run that migration.ts with the `node` command `migration plan` prints; then run `{bin} db migrate`. If it writes none (it prints `No changes detected` or `No changes to plan`) and you copied no code, run `{bin} db migrate`. If it writes none and you copied code, a migration for that code would start and end at the same contract, and `db migrate` runs such a migration only when the ref it goes to requires an invariant the migration provides, which a data transform on this database cannot provide. So run `{bin} db migrate`; then run that code's statements against the database yourself, with the database's own client. Each of these runs also applies any migration the failed run left unapplied",
      ),
    ]);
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
      `Or: To keep the field optional, make it optional again in the contract source; then run \`{bin} contract emit\`; then copy any code you wrote in the migration.ts of \`migrations/app/20261012T1200_note\`; then delete \`migrations/app/20261012T1200_note\`; then plan the migration again with \`{bin} migration plan --from ${FROM} --name note\`, adding any other statements you planned the migration with. If that plan writes a migration, add the code you copied to the migration.ts that plan writes; then run that migration.ts with the \`node\` command \`migration plan\` prints; then run \`{bin} db migrate\`. If it writes none (it prints \`No changes detected\` or \`No changes to plan\`) and you copied no code, run \`{bin} db migrate\`. If it writes none and you copied code, a migration for that code would start and end at the same contract, and \`db migrate\` runs such a migration only when the ref it goes to requires an invariant the migration provides, which a data transform on this database cannot provide. So run \`{bin} db migrate\`; then run that code's statements against the database yourself, with the database's own client. Each of these runs also applies any migration the failed run left unapplied. Each of these runs goes to the emitted contract, not to the one \`production\` names. \`production\` still names the contract the failed run was going to. To point it at the emitted contract, run \`{bin} migration ref set production <contract>\` with the emitted contract's hash`,
      `Or: To keep the field optional, make it optional again in the contract source; then run \`{bin} contract emit\`; then copy any code you wrote in the migration.ts of \`migrations/app/20261012T1200_note\`; then delete \`migrations/app/20261012T1200_note\`; then plan the migration again with \`{bin} migration plan --from ${FROM} --name note\`, adding any other statements you planned the migration with. If that plan writes a migration, add the code you copied to the migration.ts that plan writes; then run that migration.ts with the \`node\` command \`migration plan\` prints; then run \`{bin} db migrate\`. If it writes none (it prints \`No changes detected\` or \`No changes to plan\`) and you copied no code, run \`{bin} db migrate\`. If it writes none and you copied code, a migration for that code would start and end at the same contract, and \`db migrate\` runs such a migration only when the ref it goes to requires an invariant the migration provides, which a data transform on this database cannot provide. So run \`{bin} db migrate\`; then run that code's statements against the database yourself, with the database's own client. Each of these runs also applies any migration the failed run left unapplied. Each of these runs goes to the emitted contract, not to the one \`production\` names. Once one succeeds, it moves \`production\` to the emitted contract`,
    ]);
  });

  it('when the target can give a data transform an invariant, puts copied code in a migration at the same contract and applies it to a ref that requires that invariant', () => {
    const label = migrateError(
      {
        ...runnerFailed,
        rowsWithoutValue: [
          {
            field: 'Item.note',
            reason: 'nullValues',
            rows: 3,
            discriminator: false,
            dataTransformTakesInvariant: true,
          },
        ],
        failedMigration,
      },
      FROM_PROJECT,
    ).nextActions?.at(-1)?.label;
    expect(label).toBe(
      `Or: To keep the field optional, make it optional again in the contract source; then run \`{bin} contract emit\`; then copy any code you wrote in the migration.ts of \`migrations/app/20261012T1200_note\`; then delete \`migrations/app/20261012T1200_note\`; then plan the migration again with \`{bin} migration plan --from ${FROM} --name note\`, adding any other statements you planned the migration with. If that plan writes a migration, add the code you copied to the migration.ts that plan writes; then run that migration.ts with the \`node\` command \`migration plan\` prints; then run \`{bin} db migrate\`. If it writes none (it prints \`No changes detected\` or \`No changes to plan\`) and you copied no code, run \`{bin} db migrate\`. If it writes none and you copied code, a migration for that code would start and end at the same contract, and \`db migrate\` runs such a migration only when the ref it goes to requires an invariant the migration provides. So write it with \`{bin} migration new --from ${FROM} --name note\`; then add the code to the migration.ts it writes, in a \`dataTransform\` with a new \`invariantId\` that no other migration uses; then run that migration.ts with the \`node\` command \`migration new\` prints; then point a new ref, one that declares no policies, at the emitted contract with \`{bin} migration ref set <ref> <contract>\`, giving the emitted contract's hash, and add that \`invariantId\` to the \`invariants\` in the ref's file; then run \`{bin} db migrate --to <ref>\`, which runs that migration. Each of these runs also applies any migration the failed run left unapplied`,
    );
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
        "Each of these runs also applies any migration the failed run left unapplied. Each of these runs goes to the emitted contract, not to the one `production` names. Once one succeeds, it moves `production` to the emitted contract. These runs record none of `production`'s policies. Once `production` names the emitted contract, run `{bin} db migrate --to production --permit-policy-change` to record them",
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
      'Set a value in those 3 rows; then run `{bin} db migrate`',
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
    ).map((rowsWithoutValue) =>
      adviceText(
        migrateError({ ...runnerFailed, rowsWithoutValue, failedMigration }, FROM_PROJECT),
      ),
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
      ).nextActions,
    ).toEqual([
      chooseAction(
        'Set a value in those 3 rows; then run `{bin} db migrate --config app/prisma.config.ts`',
      ),
      chooseAction(
        'Or: Copy any code you wrote in the migration.ts of `app/migrations/app/20261012T1200_note`; then delete `app/migrations/app/20261012T1200_note`; then plan the migration again with `{bin} migration plan --from bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb --name note --backfill Item.note --config app/prisma.config.ts`, adding any other statements you planned the migration with; then add the code you copied to the migration.ts that plan writes, and fill in the rest of it; then run that migration.ts with the `node` command `migration plan` prints; then run `{bin} db migrate --config app/prisma.config.ts`',
      ),
      editFileAction(
        "Or: To keep the field optional, make it optional again in the contract source; then run `{bin} contract emit --config app/prisma.config.ts`; then copy any code you wrote in the migration.ts of `app/migrations/app/20261012T1200_note`; then delete `app/migrations/app/20261012T1200_note`; then plan the migration again with `{bin} migration plan --from bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb --name note --config app/prisma.config.ts`, adding any other statements you planned the migration with. If that plan writes a migration, add the code you copied to the migration.ts that plan writes; then run that migration.ts with the `node` command `migration plan` prints; then run `{bin} db migrate --config app/prisma.config.ts`. If it writes none (it prints `No changes detected` or `No changes to plan`) and you copied no code, run `{bin} db migrate --config app/prisma.config.ts`. If it writes none and you copied code, a migration for that code would start and end at the same contract, and `db migrate` runs such a migration only when the ref it goes to requires an invariant the migration provides, which a data transform on this database cannot provide. So run `{bin} db migrate --config app/prisma.config.ts`; then run that code's statements against the database yourself, with the database's own client. Each of these runs also applies any migration the failed run left unapplied",
      ),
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
      ).nextActions;
    expect([advice(failedMigration), advice(undefined)]).toEqual([
      [
        editFileAction(
          'The backfill step of field "Item.note" left those rows without a value. Make its run fill every row in `app/migrations/app/20261012T1200_note/migration.ts`; then run `node app/migrations/app/20261012T1200_note/migration.ts --config app/prisma.config.ts`; then run `{bin} db migrate --config app/prisma.config.ts`',
        ),
      ],
      [
        editFileAction(
          'The backfill step of field "Item.note" left those rows without a value. Make its run fill every row in the migration.ts of the failed migration; then run that file with node; then run `{bin} db migrate --config app/prisma.config.ts`',
        ),
      ],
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
      ).nextActions,
    ).toEqual([
      chooseAction('Do what the message says, or fix what it names, then run `{bin} db migrate`'),
    ]);
  });
});
