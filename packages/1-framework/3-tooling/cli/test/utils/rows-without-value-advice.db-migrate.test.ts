import { describe, expect, it } from 'vitest';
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
    const replan = `\`migrations/app/20261012T1200_note\`, after copying any code you wrote in its migration.ts; then plan it again with \`{bin} migration plan --from ${FROM} --name note --backfill Item.role --backfill Item.code\`, adding any other statements you planned it with; then fill in the migration.ts it writes; then run that migration.ts with the \`node\` command \`migration plan\` prints; then run \`{bin} db migrate\``;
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
      `To keep the fields required, delete ${replan}. Or: Make the fields optional in the contract source; then run \`{bin} contract emit\`; then plan it again.`,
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
      'Set a value in the rows that hold NULL in each of "Item.note", "Item.nick"; then re-run `{bin} db migrate`. Or: To keep those fields optional, make them optional again in the contract source; then run `{bin} contract emit`; then plan the migration again.',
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
      `Set a value in those 3 rows; then re-run \`{bin} db migrate\`. Or: Delete \`migrations/app/20261012T1200_note\`, after copying any code you wrote in its migration.ts; then plan it again with \`{bin} migration plan --from ${FROM} --name note --backfill Item.note\`, adding any other statements you planned it with; then fill in the migration.ts it writes; then run that migration.ts with the \`node\` command \`migration plan\` prints; then run \`{bin} db migrate\`. Or: To keep the field optional, make it optional again in the contract source; then run \`{bin} contract emit\`; then delete \`migrations/app/20261012T1200_note\`, after copying any code you wrote in its migration.ts; then plan the migration again with \`{bin} migration plan --from ${FROM} --name note\`, adding any other statements you planned it with. If \`migration plan\` writes no migration (it prints \`No changes detected\` or \`No changes to plan\`), run \`{bin} db migrate\`, which applies any migration the failed run left unapplied. If it writes a migration, put back any code you copied into its migration.ts; then run that migration.ts with the \`node\` command \`migration plan\` prints; then run \`{bin} db migrate\`.`,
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
      `To keep the field optional, make it optional again in the contract source; then run \`{bin} contract emit\`; then delete \`migrations/app/20261012T1200_note\`, after copying any code you wrote in its migration.ts; then plan the migration again with \`{bin} migration plan --from ${FROM} --name note\`, adding any other statements you planned it with. If \`migration plan\` writes no migration (it prints \`No changes detected\` or \`No changes to plan\`), run \`{bin} db migrate\`, which applies any migration the failed run left unapplied. If it writes a migration, put back any code you copied into its migration.ts; then run that migration.ts with the \`node\` command \`migration plan\` prints; then run \`{bin} db migrate\`. This run goes to the emitted contract, not to the one \`production\` names. \`production\` still names the contract the failed run was going to. To point it at the emitted contract, run \`{bin} migration ref set production <contract>\` with the emitted contract's hash`,
      `To keep the field optional, make it optional again in the contract source; then run \`{bin} contract emit\`; then delete \`migrations/app/20261012T1200_note\`, after copying any code you wrote in its migration.ts; then plan the migration again with \`{bin} migration plan --from ${FROM} --name note\`, adding any other statements you planned it with. If \`migration plan\` writes no migration (it prints \`No changes detected\` or \`No changes to plan\`), run \`{bin} db migrate\`, which applies any migration the failed run left unapplied. If it writes a migration, put back any code you copied into its migration.ts; then run that migration.ts with the \`node\` command \`migration plan\` prints; then run \`{bin} db migrate\`. This run goes to the emitted contract, not to the one \`production\` names. It then moves \`production\` to the emitted contract`,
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
        "then run `{bin} db migrate`. This run goes to the emitted contract, not to the one `production` names. It then moves `production` to the emitted contract. This run records none of `production`'s policies. Once `production` names the emitted contract, run `{bin} db migrate --to production --permit-policy-change` to record them",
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
      'Set a value in those 3 rows; then re-run `{bin} db migrate`',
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
      `Set a value in those 3 rows; then re-run \`{bin} db migrate --config app/prisma.config.ts\`. Or: Delete \`app/migrations/app/20261012T1200_note\`, after copying any code you wrote in its migration.ts; then plan it again with \`{bin} migration plan --from ${FROM} --name note --backfill Item.note --config app/prisma.config.ts\`, adding any other statements you planned it with; then fill in the migration.ts it writes; then run that migration.ts with the \`node\` command \`migration plan\` prints; then run \`{bin} db migrate --config app/prisma.config.ts\`. Or: To keep the field optional, make it optional again in the contract source; then run \`{bin} contract emit --config app/prisma.config.ts\`; then delete \`app/migrations/app/20261012T1200_note\`, after copying any code you wrote in its migration.ts; then plan the migration again with \`{bin} migration plan --from ${FROM} --name note --config app/prisma.config.ts\`, adding any other statements you planned it with. If \`migration plan\` writes no migration (it prints \`No changes detected\` or \`No changes to plan\`), run \`{bin} db migrate --config app/prisma.config.ts\`, which applies any migration the failed run left unapplied. If it writes a migration, put back any code you copied into its migration.ts; then run that migration.ts with the \`node\` command \`migration plan\` prints; then run \`{bin} db migrate --config app/prisma.config.ts\`.`,
    );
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
      'The backfill step of field "Item.note" left those rows without a value. Make its run fill every row in `app/migrations/app/20261012T1200_note/migration.ts`; then run `node app/migrations/app/20261012T1200_note/migration.ts --config app/prisma.config.ts`; then re-run `{bin} db migrate --config app/prisma.config.ts`.',
      'The backfill step of field "Item.note" left those rows without a value. Make its run fill every row in the migration.ts of the failed migration; then run that file with node; then re-run `{bin} db migrate --config app/prisma.config.ts`.',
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
});
