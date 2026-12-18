import { policyRuleBreaches } from '@repo/test-utils/policy-rule';
import { expect } from 'vitest';
import { MysqlMigrationPlanner } from '../src/core/migrations/planner';

const plan = MysqlMigrationPlanner.prototype.plan;

MysqlMigrationPlanner.prototype.plan = function checkedPlan(
  this: MysqlMigrationPlanner,
  ...args: Parameters<typeof plan>
) {
  const result = plan.apply(this, args);
  if (result.kind === 'failure') expect(policyRuleBreaches(result.conflicts)).toEqual([]);
  return result;
};
