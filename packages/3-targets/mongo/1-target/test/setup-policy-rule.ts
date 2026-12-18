import { policyRuleBreaches } from '@repo/test-utils/policy-rule';
import { beforeAll, expect } from 'vitest';

let wrapped = false;

beforeAll(async () => {
  if (wrapped) return;
  wrapped = true;
  const { MongoMigrationPlanner } = await import('../src/core/migrations/mongo-planner');

  const plan = MongoMigrationPlanner.prototype.plan;
  MongoMigrationPlanner.prototype.plan = function checkedPlan(
    this: InstanceType<typeof MongoMigrationPlanner>,
    ...args: Parameters<typeof plan>
  ) {
    const result = plan.apply(this, args);
    if (result.kind === 'failure') expect(policyRuleBreaches(result.conflicts)).toEqual([]);
    return result;
  };

  const planCalls = MongoMigrationPlanner.prototype.planCalls;
  MongoMigrationPlanner.prototype.planCalls = function checkedPlanCalls(
    this: InstanceType<typeof MongoMigrationPlanner>,
    ...args: Parameters<typeof planCalls>
  ) {
    const result = planCalls.apply(this, args);
    if (result.kind === 'failure') expect(policyRuleBreaches(result.conflicts)).toEqual([]);
    return result;
  };
});
