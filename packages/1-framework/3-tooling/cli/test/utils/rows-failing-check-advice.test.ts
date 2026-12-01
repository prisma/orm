import { migrationRunnerFailure } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { dbUpdateRunnerFailureError } from '../../src/utils/db-update-failure';
import { migrateRunnerFailureError } from '../../src/utils/migrate-failure';
import { NOT_RECORDED_REASON, originOf, reference, toEmitted } from './plan-origins';
import { onDisk } from './runner-failure-errors';

const PROJECT = { cwd: '/work/app', configPath: undefined, dbGiven: false };
const FROM = 'sha256:0123';
const QUERY = `SELECT * FROM "public"."user" WHERE NOT ("address" IS NULL)`;

const failure = migrationRunnerFailure(
  'MIGRATION.EXECUTION_FAILED',
  'Rows of table "user" fail check "user_address_shape_5c02601b" on column "address", so the check cannot be added.',
  { why: `Find them with \`${QUERY}\`.`, meta: { databaseUnchanged: true } },
);

const replacing = {
  check: 'user_address_shape_5c02601b',
  replacedCheck: 'user_address_shape_9a7e984c',
} as const;

const { replacedCheck: _replaced, ...adding } = replacing;

function labels(error: { readonly nextActions?: readonly { readonly label: string }[] }) {
  return (error.nextActions ?? []).map(({ label }) => label);
}

describe('the advice when existing rows fail a check the apply adds', () => {
  it('on db migrate, says to update the rows in the failed migration between the drop of the old check and the add of the new one', () => {
    const error = migrateRunnerFailureError(
      failure,
      { rowsFailingCheck: replacing },
      onDisk({ directory: '/work/app/migrations/app/20260101T0000_country', from: FROM }),
      PROJECT,
      true,
    );

    expect(labels(error)).toEqual([
      'To keep the data, add an operation that updates those rows to fit check "user_address_shape_5c02601b" to `migrations/app/20260101T0000_country/migration.ts`, after the operation that drops check "user_address_shape_9a7e984c" and before the operation that adds check "user_address_shape_5c02601b"; then run `node migrations/app/20260101T0000_country/migration.ts`; then run `{bin} db migrate`',
    ]);
    expect(JSON.stringify(error.nextActions)).not.toContain('--to');
  });

  it('on db migrate, says to fix the rows first when the check replaces none, and to re-run with the same flags', () => {
    const error = migrateRunnerFailureError(
      failure,
      { rowsFailingCheck: adding },
      onDisk({ directory: '/work/app/migrations/app/20260101T0000_country', from: FROM }),
      { ...PROJECT, rerunArgs: ['--advance-ref', 'db'] },
      true,
    );

    expect(labels(error)).toEqual([
      'Update or delete those rows so they fit check "user_address_shape_5c02601b"; then run `{bin} db migrate --advance-ref db`',
    ]);
  });

  it('on db update, says it cannot keep the data, and to plan the change with migration plan instead', () => {
    const error = dbUpdateRunnerFailureError(
      failure,
      { rowsFailingCheck: replacing },
      { migrationPlan: toEmitted(originOf(FROM)), invocation: PROJECT },
    );

    expect(labels(error)).toEqual([
      '`{bin} db update` cannot keep this data. Plan the change with `{bin} migration plan --from sha256:0123`; then add an operation that updates those rows to fit check "user_address_shape_5c02601b" to the migration.ts that plan writes, after the operation that drops check "user_address_shape_9a7e984c" and before the operation that adds check "user_address_shape_5c02601b"; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `{bin} db migrate`',
    ]);
    expect(JSON.stringify(error.nextActions)).not.toContain('drift');
  });

  it('on db update --to a ref, plans the change to that ref and applies to it', () => {
    const error = dbUpdateRunnerFailureError(
      failure,
      { rowsFailingCheck: replacing },
      { migrationPlan: { from: originOf(FROM), to: reference('production') }, invocation: PROJECT },
    );

    expect(labels(error)).toEqual([
      '`{bin} db update` cannot keep this data. Plan the change with `{bin} migration plan --from sha256:0123 --to production`; then add an operation that updates those rows to fit check "user_address_shape_5c02601b" to the migration.ts that plan writes, after the operation that drops check "user_address_shape_9a7e984c" and before the operation that adds check "user_address_shape_5c02601b"; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `{bin} db migrate --to production`',
    ]);
  });

  it('on db update with no migration at the database contract, says to drop the old check and fix the rows in the database', () => {
    const error = dbUpdateRunnerFailureError(
      failure,
      { rowsFailingCheck: replacing },
      { migrationPlan: toEmitted(originOf(undefined)), invocation: PROJECT },
    );

    expect(labels(error)).toEqual([
      `\`{bin} db update\` cannot keep this data, and no migration can be planned for it. ${NOT_RECORDED_REASON}.` +
        ' Drop check "user_address_shape_9a7e984c" in the database yourself; then update those rows to fit check "user_address_shape_5c02601b"; then run `{bin} db update`',
    ]);
  });

  it('on db update with the database already at the target, says to drop the old check and fix the rows in the database', () => {
    const error = dbUpdateRunnerFailureError(
      failure,
      { rowsFailingCheck: replacing },
      {
        migrationPlan: {
          ...toEmitted(originOf(FROM)),
          migrationsToTarget: { kind: 'none-needed' },
        },
        invocation: PROJECT,
      },
    );

    expect(labels(error)).toEqual([
      '`{bin} db update` cannot keep this data, and no migration can be planned for it. The database is already at the emitted contract and records every invariant it requires, so there is no migration to apply.' +
        ' Drop check "user_address_shape_9a7e984c" in the database yourself; then update those rows to fit check "user_address_shape_5c02601b"; then run `{bin} db update`',
    ]);
  });

  it('on db update, says to fix the rows first when the check replaces none', () => {
    const error = dbUpdateRunnerFailureError(
      failure,
      { rowsFailingCheck: adding },
      { migrationPlan: toEmitted(originOf(FROM)), invocation: PROJECT },
    );

    expect(labels(error)).toEqual([
      'Update or delete those rows so they fit check "user_address_shape_5c02601b"; then run `{bin} db update`',
    ]);
  });
});
