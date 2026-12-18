import { policyRuleBreaches } from '@repo/test-utils/policy-rule';
import { expect } from 'vitest';
import { MongoMigrationPlanner } from '../src/core/migrations/mongo-planner';

const plan = MongoMigrationPlanner.prototype.plan;

MongoMigrationPlanner.prototype.plan = function checkedPlan(
  this: MongoMigrationPlanner,
  ...args: Parameters<typeof plan>
) {
  const result = plan.apply(this, args);
  if (result.kind === 'failure') expect(policyRuleBreaches(result.conflicts)).toEqual([]);
  return result;
};

const planCalls = MongoMigrationPlanner.prototype.planCalls;

MongoMigrationPlanner.prototype.planCalls = function checkedPlanCalls(
  this: MongoMigrationPlanner,
  ...args: Parameters<typeof planCalls>
) {
  const result = planCalls.apply(this, args);
  if (result.kind === 'failure') expect(policyRuleBreaches(result.conflicts)).toEqual([]);
  return result;
};
