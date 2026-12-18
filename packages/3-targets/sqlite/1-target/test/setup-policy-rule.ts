import { policyRuleBreaches } from '@repo/test-utils/policy-rule';
import { expect } from 'vitest';
import { SqliteMigrationPlanner } from '../src/core/migrations/planner';

const plan = SqliteMigrationPlanner.prototype.plan;

SqliteMigrationPlanner.prototype.plan = function checkedPlan(
  this: SqliteMigrationPlanner,
  ...args: Parameters<typeof plan>
) {
  const result = plan.apply(this, args);
  if (result.kind === 'failure') expect(policyRuleBreaches(result.conflicts)).toEqual([]);
  return result;
};
