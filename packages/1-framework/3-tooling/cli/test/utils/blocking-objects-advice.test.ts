import { migrationRunnerFailure } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { dbUpdateRunnerFailureError } from '../../src/utils/db-update-failure';
import { migrateRunnerFailureError } from '../../src/utils/migrate-failure';
import { chooseAction } from '../../src/utils/next-actions';
import { originOf, toEmitted } from './plan-origins';

const PROJECT = { cwd: '/work/app', configPath: undefined, dbGiven: false };

const blocked = migrationRunnerFailure(
  'MIGRATION.EXECUTION_FAILED',
  'Table "billing"."audit_log" cannot be dropped while view billing.v_paid depends on it.',
  { meta: { blockingObjects: [{ kind: 'view', name: 'billing.v_paid' }] } },
);

describe('the advice for an operation that objects in the database block', () => {
  it('on db update, says to drop or change the objects named, then run it again with its statements', () => {
    expect(
      dbUpdateRunnerFailureError(
        blocked,
        {},
        {
          migrationPlan: toEmitted(originOf(undefined)),
          invocation: { ...PROJECT, rerunArgs: ['--delete', 'billing'] },
        },
      ).nextActions,
    ).toEqual([
      chooseAction(
        'Drop or change view billing.v_paid in the database yourself; then run `{bin} db update --delete billing`',
      ),
    ]);
  });

  it('on db migrate, says the same', () => {
    expect(migrateRunnerFailureError(blocked, {}, undefined, PROJECT, true).nextActions).toEqual([
      chooseAction(
        'Drop or change view billing.v_paid in the database yourself; then run `{bin} db migrate`',
      ),
    ]);
  });

  it('on db migrate, repeats the --to the run was given', () => {
    expect(
      migrateRunnerFailureError(
        blocked,
        {},
        undefined,
        {
          ...PROJECT,
          rerunArgs: ['--to', 'c1a2b3'],
        },
        true,
      ).nextActions,
    ).toEqual([
      chooseAction(
        'Drop or change view billing.v_paid in the database yourself; then run `{bin} db migrate --to c1a2b3`',
      ),
    ]);
  });
});
