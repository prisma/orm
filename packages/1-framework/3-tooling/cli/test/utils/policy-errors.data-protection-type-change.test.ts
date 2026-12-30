import { describe, expect, it } from 'vitest';
import { errorDataProtectionForbids } from '../../src/utils/policy-errors';
import type { CliInvocation } from '../../src/utils/printed-command';
import { adviceText } from '../helpers/advice';
import { NOT_RECORDED, NOT_RECORDED_REASON, reference } from './plan-origins';

const invocation: CliInvocation = { cwd: '/work/app', configPath: undefined, dbGiven: true };

describe('errorDataProtectionForbids advice', () => {
  it('advises --convert through migration plan for a type change db update refuses', () => {
    const envelope = errorDataProtectionForbids({
      spaceId: 'app',
      command: 'db update',
      refusals: [
        {
          setting: 'dataLoss',
          source: { kind: 'database' },
          operations: [
            {
              spaceId: 'app',
              operationId: 'column.user.age.type',
              subject: 'User.age',
              label: 'Change the type of column "age"',
              loss: 'typeChange',
            },
          ],
        },
      ],
      invocation: { ...invocation, configPath: 'app.config.ts' },
      migrationPlan: { from: reference('db'), to: { kind: 'default' } },
    }).toEnvelope();

    expect(envelope.nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          "This database's data protection policy forbids losing data, so these operations cannot run on it. If a model or field was only renamed, state the rename with --rename <old>:<new>. For a type change, plan the conversion with `{bin} migration plan --from db --convert <field> --config app.config.ts`; then write it in the migration.ts that plan writes; then run the migration.ts that plan writes with `node <migration directory>/migration.ts --config app.config.ts`; then run `{bin} db migrate --config app.config.ts --db <url>`. Otherwise put back in the contract source what these operations remove; then run `{bin} contract emit --config app.config.ts`; then run `{bin} db update --config app.config.ts --db <url>`.",
      },
    ]);
  });

  it('ends the --convert plan at the ref db update was given', () => {
    const error = errorDataProtectionForbids({
      spaceId: 'app',
      command: 'db update',
      refusals: [
        {
          setting: 'dataLoss',
          source: { kind: 'ref', refName: 'production' },
          operations: [
            {
              spaceId: 'app',
              operationId: 'column.user.age.type',
              subject: 'User.age',
              label: 'Change the type of column "age"',
              loss: 'typeChange',
            },
          ],
        },
      ],
      invocation,
      migrationPlan: { from: reference('db'), to: reference('production') },
    });

    expect(adviceText(error)).toContain(
      'production declares a data protection policy that forbids losing data, so these operations cannot run on the database it describes. If a model or field was only renamed, state the rename with --rename <old>:<new>. For a type change, plan the conversion with `{bin} migration plan --from db --to production --convert <field>`; then write it in the migration.ts that plan writes; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `{bin} db migrate --to production --db <url>`. Otherwise put back in the contract source what these operations remove; then run `{bin} contract emit`; then run `{bin} db update --db <url>`.',
    );
  });

  it('points a type change at the migrations on disk that already lead to the ref, and plans no second path', () => {
    const error = errorDataProtectionForbids({
      spaceId: 'app',
      command: 'db update',
      refusals: [
        {
          setting: 'dataLoss',
          source: { kind: 'ref', refName: 'production' },
          operations: [
            {
              spaceId: 'app',
              operationId: 'column.user.age.type',
              subject: 'User.age',
              label: 'Change the type of column "age"',
              loss: 'typeChange',
            },
          ],
        },
      ],
      invocation: { ...invocation, rerunArgs: ['--to', 'production', '--permit-policy-change'] },
      migrationPlan: {
        from: reference('db'),
        to: reference('production'),
        migrationsToTarget: { kind: 'on-disk' },
      },
    });

    expect(adviceText(error)).not.toContain('{bin} migration plan');
    expect(adviceText(error)).toContain(
      'production declares a data protection policy that forbids losing data, so these operations cannot run on the database it describes. If a model or field was only renamed, state the rename with --rename <old>:<new>. Migrations on disk already lead from the database to `production`, so a migration planned now would be a second path between the same two contracts, and `db migrate` applies only one of them. For a type change, write the conversion in the migration.ts of the migration that changes the field; then run that migration.ts with `node`; then apply the migrations with `{bin} db migrate --to production --permit-policy-change --db <url>`. Otherwise put back in the contract source what these operations remove; then run `{bin} contract emit`; then run `{bin} db update --db <url>`.',
    );
  });

  it('says why a type change cannot be written as a migration when no plan can start where the database is', () => {
    const error = errorDataProtectionForbids({
      spaceId: 'app',
      command: 'db update',
      refusals: [
        {
          setting: 'dataLoss',
          source: { kind: 'database' },
          operations: [
            {
              spaceId: 'app',
              operationId: 'column.user.age.type',
              subject: 'User.age',
              label: 'Change the type of column "age"',
              loss: 'typeChange',
            },
          ],
        },
      ],
      invocation,
      migrationPlan: { from: NOT_RECORDED, to: { kind: 'default' } },
    });

    expect(adviceText(error)).toContain(
      `A type change cannot be written as a migration here. ${NOT_RECORDED_REASON}.`,
    );
    expect(adviceText(error)).not.toContain('migration plan --');
  });

  it('says why a type change cannot be written as a migration when the database is already at the target', () => {
    const error = errorDataProtectionForbids({
      spaceId: 'app',
      command: 'db update',
      refusals: [
        {
          setting: 'dataLoss',
          source: { kind: 'database' },
          operations: [
            {
              spaceId: 'app',
              operationId: 'column.user.age.type',
              subject: 'User.age',
              label: 'Change the type of column "age"',
              loss: 'typeChange',
            },
          ],
        },
      ],
      invocation,
      migrationPlan: {
        from: { kind: 'reference', reference: 'db' },
        to: { kind: 'default' },
        migrationsToTarget: { kind: 'none-needed' },
      },
    });

    expect(adviceText(error)).toContain(
      'A type change cannot be written as a migration here. The database is already at the emitted contract and records every invariant it requires, so there is no migration to apply.',
    );
  });

  it.each(['db migrate', 'db update', 'migration plan'] as const)(
    'never offers --permit-policy-change, --delete or --allow from %s',
    (command) => {
      const error = errorDataProtectionForbids({
        spaceId: 'app',
        command,
        refusals: [
          {
            setting: 'dataLoss',
            source: { kind: 'database' },
            operations: [{ spaceId: 'app', subject: 'User.age', label: 'x', loss: 'typeChange' }],
          },
          {
            setting: 'accessWidening',
            source: { kind: 'database' },
            operations: [{ spaceId: 'app', subject: 'User', label: 'y' }],
          },
        ],
        invocation,
      }).toEnvelope();

      expect(adviceText(error)).not.toMatch(/--permit-policy-change|--delete|--allow/);
    },
  );
});
