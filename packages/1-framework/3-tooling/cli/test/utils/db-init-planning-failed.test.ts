import { describe, expect, it } from 'vitest';
import { dbInitPlanningFailedError } from '../../src/utils/db-init-failure';
import { chooseAction, editFileAction, runCommandAction } from '../../src/utils/next-actions';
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

const APPLY_WITH_DB_UPDATE = 'Apply the change with db update, which also applies widening changes';

const CONTEXT = {
  migrationPlanOrigin: reference('@empty'),
  invocation: undefined,
  targetId: 'postgres',
};

describe('dbInitPlanningFailedError', () => {
  it('points at db update when any conflict is a refused operation class, beside conflicts that are not', () => {
    const error = dbInitPlanningFailedError([typeMismatch, refusedWidening], CONTEXT);
    expect({ code: error.code, why: error.why, nextActions: error.nextActions }).toEqual({
      code: 'MIGRATION.PLANNING_FAILED',
      why: 'Column "user"."age" changes type\nwidening operation disallowed. `db init` applies only additive changes.',
      nextActions: [runCommandAction(APPLY_WITH_DB_UPDATE, '{bin} db update')],
    });
  });

  it('names the database in the db update it points at when the run was given --db', () => {
    const error = dbInitPlanningFailedError([refusedWidening], {
      ...CONTEXT,
      invocation: { cwd: '/work', configPath: undefined, dbGiven: true },
    });
    expect(error.nextActions).toEqual([
      runCommandAction(APPLY_WITH_DB_UPDATE, '{bin} db update --db <url>'),
    ]);
  });

  it('says what to put for the start of the plan, when the migration history has more than one end', () => {
    const error = dbInitPlanningFailedError(
      [
        {
          kind: 'MIGRATION.POLICY_VIOLATION',
          summary: 'data operation disallowed',
          refusedOperationClass: 'data',
        },
      ],
      {
        ...CONTEXT,
        migrationPlanOrigin: {
          kind: 'ambiguous',
          candidates: ['add_posts', 'add_tags'],
          reason: 'The migration history has more than one end',
        },
      },
    );
    expect(error.nextActions).toEqual([
      chooseAction(
        'Since db update does not apply data operations, which a migration can include, plan a migration with `{bin} migration plan --from <contract>`. The migration history has more than one end, so replace <contract> with one of `add_posts`, `add_tags`.',
      ),
      editFileAction(
        'Then replace each placeholder(...) call in the migration.ts that plan writes, if it has any',
      ),
      runCommandAction('Then run that migration.ts', 'node <migration directory>/migration.ts'),
      chooseAction('Then apply it with `{bin} db migrate`'),
    ]);
  });

  it('says why no migration can be planned for data operations, when none can', () => {
    const error = dbInitPlanningFailedError(
      [
        {
          kind: 'MIGRATION.POLICY_VIOLATION',
          summary: 'data operation disallowed',
          refusedOperationClass: 'data',
        },
      ],
      { ...CONTEXT, migrationPlanOrigin: { kind: 'none', reason: 'No migration ends there' } },
    );
    expect({ why: error.why, nextActions: error.nextActions }).toEqual({
      why: 'data operation disallowed. `db init` applies only additive changes, and `db update` does not apply data operations. No migration can be planned for them.',
      nextActions: [chooseAction('No migration ends there')],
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
