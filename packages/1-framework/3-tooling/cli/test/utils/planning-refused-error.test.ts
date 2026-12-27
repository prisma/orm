import { asNamespaceId } from '@internal/contract/types';
import type { ResolvedEnumValueRenameStatement } from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { describe, expect, it } from 'vitest';
import { errorMigrationPlanningFailed } from '../../src/utils/cli-errors';
import { planningRefusedError } from '../../src/utils/planning-refused-error';
import { NOT_RECORDED, reference } from './plan-origins';

function rename(from: string, to: string): ResolvedEnumValueRenameStatement {
  return {
    kind: 'rename',
    entity: 'enumValue',
    from: { namespaceId: asNamespaceId('app'), enum: 'Status', member: from },
    to: { namespaceId: asNamespaceId('app'), enum: 'Status', member: to },
  };
}

const PROJECT = { cwd: '/work/app', configPath: undefined, dbGiven: false };
const active = rename('ACTIVE', 'X');
const old = rename('OLD', 'Y');
const cycle = [active, old];
const other = rename('DONE', 'FINISHED');
const conflict = {
  kind: 'MIGRATION.STATEMENT_REFUSED',
  summary:
    'Cannot rename enum value "Status.ACTIVE" to "Status.X": the renames move stored values in a cycle',
  why: 'Leave out the renames in the cycle, and write the rewrites by hand.',
  refusedStatement: active,
  leaveOut: cycle,
};

const withoutOr = (label: string) => label.replace(/^Or /, '').toLowerCase();

describe('a planning refusal that can be written by hand', () => {
  it('prints the plan without the statements to leave out, keeping the run statements and --from', () => {
    const error = planningRefusedError([conflict], {
      invocation: PROJECT,
      migrationPlan: { from: reference('sha256:0123'), to: { kind: 'default' } },
      statements: [
        { verb: 'rename', text: 'Status.ACTIVE:Status.X' },
        { verb: 'rename', text: 'Status.DONE:Status.FINISHED' },
        { verb: 'delete', text: 'Legacy' },
        { verb: 'rename', text: 'Status.OLD:Status.Y' },
      ],
      resolved: [active, other, old],
      targetId: 'postgres',
    });

    expect({
      code: error.code,
      actions: (error.nextActions ?? []).map(({ label }) => label),
    }).toEqual({
      code: 'MIGRATION.PLANNING_FAILED',
      actions: [
        conflict.why,
        'To write the rewrites by hand, plan the change without --rename Status.ACTIVE:Status.X and --rename Status.OLD:Status.Y with `{bin} migration plan --from sha256:0123 --rename Status.DONE:Status.FINISHED --delete Legacy`; then add the rewrites the message describes to the migration.ts that plan writes; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `{bin} db migrate`',
      ],
    });
  });

  it('keeps the --to the plan was given', () => {
    const error = planningRefusedError([conflict], {
      invocation: PROJECT,
      migrationPlan: { from: reference('sha256:0123'), to: reference('staging') },
      statements: [{ verb: 'rename', text: 'Status.ACTIVE:Status.X' }],
      resolved: [active],
      targetId: 'postgres',
    });

    expect((error.nextActions ?? []).map(({ label }) => label)).toEqual([
      conflict.why,
      'To write the rewrites by hand, plan the change without --rename Status.ACTIVE:Status.X with `{bin} migration plan --from sha256:0123 --to staging`; then add the rewrites the message describes to the migration.ts that plan writes; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `{bin} db migrate --to staging`',
    ]);
  });

  it('gives each line of a conflict its own action', () => {
    const { nextActions } = planningRefusedError([{ ...conflict, why: 'First.\n  Second.' }], {
      invocation: PROJECT,
      migrationPlan: { from: reference('sha256:0123'), to: { kind: 'default' } },
      statements: [{ verb: 'rename', text: 'Status.ACTIVE:Status.X' }],
      resolved: [active],
      targetId: 'postgres',
    });

    expect((nextActions ?? []).map(({ label }) => label)).toEqual([
      'First.',
      '  Second.',
      expect.stringContaining('To write the rewrites by hand, plan the change without'),
    ]);
  });

  it.each([
    ['has no why', undefined],
    ['has an empty why', ' \n'],
  ])(
    'gives the general advice as an alternative after the plan when the conflict %s',
    (_name, why) => {
      const { why: _, ...unadvised } = conflict;
      const { nextActions } = planningRefusedError([{ ...unadvised, ...ifDefined('why', why) }], {
        invocation: PROJECT,
        migrationPlan: { from: reference('sha256:0123'), to: { kind: 'default' } },
        statements: [{ verb: 'rename', text: 'Status.ACTIVE:Status.X' }],
        resolved: [active],
        targetId: 'postgres',
      });

      expect(nextActions).toEqual([
        {
          kind: 'user-choice',
          label: expect.stringContaining('To write the rewrites by hand, plan the change without'),
        },
        {
          kind: 'run-command',
          label: 'Or inspect conflicts',
          command: '{bin} db verify --schema-only',
        },
        { kind: 'user-choice', label: 'Or ensure the database is empty' },
      ]);
    },
  );

  it('repeats --config and --db in the command of the general advice', () => {
    const { why: _, ...unadvised } = conflict;
    const { nextActions } = planningRefusedError([unadvised], {
      invocation: { ...PROJECT, configPath: 'config/prisma.config.ts', dbGiven: true },
      migrationPlan: { from: reference('sha256:0123'), to: { kind: 'default' } },
      statements: [{ verb: 'rename', text: 'Status.ACTIVE:Status.X' }],
      resolved: [active],
      targetId: 'postgres',
    });

    expect(nextActions?.[1]).toEqual({
      kind: 'run-command',
      label: 'Or inspect conflicts',
      command: '{bin} db verify --schema-only --config config/prisma.config.ts --db <url>',
    });
  });

  it('gives the same general advice as the planning failure itself, as an alternative', () => {
    const { why: _, ...unadvised } = conflict;
    const general = errorMigrationPlanningFailed({ conflicts: [unadvised] }).nextActions ?? [];
    const [, ...afterThePlan] =
      planningRefusedError([unadvised], {
        invocation: PROJECT,
        migrationPlan: { from: reference('sha256:0123'), to: { kind: 'default' } },
        statements: [{ verb: 'rename', text: 'Status.ACTIVE:Status.X' }],
        resolved: [active],
        targetId: 'postgres',
      }).nextActions ?? [];

    expect(general).toHaveLength(2);
    expect(afterThePlan.map((action) => ({ ...action, label: withoutOr(action.label) }))).toEqual(
      general.map((action) => ({ ...action, label: withoutOr(action.label) })),
    );
  });

  it('is the plain planning failure when no conflict can be written by hand', () => {
    const { leaveOut: _, ...plain } = conflict;
    expect(
      planningRefusedError([plain], {
        invocation: PROJECT,
        migrationPlan: { from: NOT_RECORDED, to: { kind: 'default' } },
        statements: [],
        resolved: [],
        targetId: 'postgres',
      }).nextActions,
    ).toEqual([{ kind: 'user-choice', label: conflict.why }]);
  });
});

describe('a planning refusal whose conflict kind is not a code', () => {
  it('is a bug in the target, which it names', () => {
    expect(() =>
      planningRefusedError([{ kind: 'statementRefused', summary: 'refused' }], {
        invocation: PROJECT,
        migrationPlan: { from: reference('sha256:0123'), to: { kind: 'default' } },
        statements: [],
        resolved: [],
        targetId: 'mongo',
      }),
    ).toThrow(
      expect.objectContaining({
        name: 'InvariantError',
        message: expect.stringContaining('"statementRefused"'),
      }),
    );
  });
});
