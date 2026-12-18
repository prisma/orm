import { describe, expect, it } from 'vitest';
import { renameRefused } from '../src/core/migrations/storage-renames';
import type { SqlPlannerConflict } from '../src/core/migrations/types';
import { renameModel } from './statement-fixtures';

const location = { namespaceId: 'app', table: 'User' };

function policyRuleHolds(conflict: SqlPlannerConflict): boolean {
  return (
    (conflict.kind === 'MIGRATION.POLICY_VIOLATION') ===
    (conflict.refusedOperationClass !== undefined)
  );
}

describe('the code of a refused rename', () => {
  const statement = renameModel('Profile', 'User');

  it.each([
    ['a statement the policy refuses', statement, 'widening', 'MIGRATION.POLICY_VIOLATION'],
    ['a change the policy refuses', undefined, 'widening', 'MIGRATION.POLICY_VIOLATION'],
    ['a statement refused for another reason', statement, undefined, 'MIGRATION.STATEMENT_REFUSED'],
    [
      'a change refused for another reason',
      undefined,
      undefined,
      'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
    ],
  ] as const)('is %s', (_, refusedStatement, refusedOperationClass, kind) => {
    const conflict = renameRefused(
      refusedStatement,
      'summary',
      'why',
      location,
      refusedOperationClass,
    );

    expect({ kind: conflict.kind, policyRuleHolds: policyRuleHolds(conflict) }).toEqual({
      kind,
      policyRuleHolds: true,
    });
  });

  it('keeps the statement on a policy refusal', () => {
    expect(renameRefused(statement, 'summary', 'why', location, 'widening')).toMatchObject({
      kind: 'MIGRATION.POLICY_VIOLATION',
      refusedStatement: statement,
      refusedOperationClass: 'widening',
    });
  });
});
