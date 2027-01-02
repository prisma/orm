import { describe, expect, it } from 'vitest';
import { dbInitPlanningFailedError } from '../../src/utils/db-init-failure';
import { reference } from './plan-origins';

const typeMismatch = {
  kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
  summary: 'Column "user"."age" changes type',
};
const refusedWidening = {
  kind: 'MIGRATION.POLICY_VIOLATION',
  summary: 'widening operation disallowed',
  refusedOperationClass: 'widening',
} as const;

const CONTEXT = {
  migrationPlanOrigin: reference('@empty'),
  invocation: undefined,
  targetId: 'postgres',
};

const LOOK =
  'Look first at what db update would do. It also drops what no contract declares, which can belong to another program, and asks only before it loses data, unless the database permits that';

describe('dbInitPlanningFailedError', () => {
  it('points at db update, after its dry run, when any conflict is a refused operation class, beside conflicts that are not', () => {
    const error = dbInitPlanningFailedError([typeMismatch, refusedWidening], CONTEXT);
    expect({ code: error.code, nextActions: error.nextActions }).toEqual({
      code: 'MIGRATION.PLANNING_FAILED',
      nextActions: [
        { kind: 'run-command', label: LOOK, command: '{bin} db update --dry-run' },
        {
          kind: 'run-command',
          label: 'If it drops nothing that has to stay, apply the change with db update',
          command: '{bin} db update',
        },
      ],
    });
  });

  it('names the database in the db update it points at when the run was given --db', () => {
    const error = dbInitPlanningFailedError([refusedWidening], {
      ...CONTEXT,
      invocation: { cwd: '/work', configPath: undefined, dbGiven: true },
    });
    expect({ fix: error.fix, nextActions: error.nextActions }).toEqual({
      fix: '`db init` applies only additive changes. db update also drops what no contract declares, which can belong to another program, and asks only before it loses data, unless the database permits that. So look first at what it would do, with `{bin} db update --dry-run --db <url>`. If it drops nothing that has to stay, run `{bin} db update --db <url>`, which also applies widening and destructive ones once you answer what each operation that would lose data means, with `--delete` or `--rename`.',
      nextActions: [
        { kind: 'run-command', label: LOOK, command: '{bin} db update --dry-run --db <url>' },
        {
          kind: 'run-command',
          label: 'If it drops nothing that has to stay, apply the change with db update',
          command: '{bin} db update --db <url>',
        },
      ],
    });
  });

  it('keeps the planning failure as it is when no operation class was refused', () => {
    const error = dbInitPlanningFailedError([typeMismatch], CONTEXT);
    expect({ code: error.code, why: error.why }).toEqual({
      code: 'MIGRATION.PLANNING_FAILED',
      why: 'Column "user"."age" changes type',
    });
  });
});

describe('dbInitPlanningFailedError for a conflict kind that is not a code', () => {
  it('is a bug in the target, which it names', () => {
    expect(() =>
      dbInitPlanningFailedError([{ kind: 'policy-violation', summary: 'refused' }], CONTEXT),
    ).toThrow(
      expect.objectContaining({
        name: 'InvariantError',
        message: expect.stringMatching(/"postgres" target.*"policy-violation"/),
      }),
    );
  });
});
