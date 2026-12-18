import { policyRuleBreaches } from '@repo/test-utils/policy-rule';
import { beforeAll, expect } from 'vitest';

let wrapped = false;

beforeAll(async () => {
  if (wrapped) return;
  wrapped = true;
  const { MysqlMigrationPlanner } = await import('../src/core/migrations/planner');

  const plan = MysqlMigrationPlanner.prototype.plan;
  MysqlMigrationPlanner.prototype.plan = function checkedPlan(
    this: InstanceType<typeof MysqlMigrationPlanner>,
    ...args: Parameters<typeof plan>
  ) {
    const result = plan.apply(this, args);
    if (result.kind === 'failure') expect(policyRuleBreaches(result.conflicts)).toEqual([]);
    return result;
  };
});
