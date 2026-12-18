import { policyRuleBreaches } from '@repo/test-utils/policy-rule';
import { expect } from 'vitest';
import { PostgresMigrationPlanner } from '../src/core/migrations/planner';

const plan = PostgresMigrationPlanner.prototype.plan;

PostgresMigrationPlanner.prototype.plan = function checkedPlan(
  this: PostgresMigrationPlanner,
  ...args: Parameters<typeof plan>
) {
  const result = plan.apply(this, args);
  if (result.kind === 'failure') expect(policyRuleBreaches(result.conflicts)).toEqual([]);
  return result;
};
