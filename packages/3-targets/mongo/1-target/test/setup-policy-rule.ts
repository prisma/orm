import { expect } from 'vitest';
import { MongoMigrationPlanner } from '../src/core/migrations/mongo-planner';
import { policyRuleBreaches } from './policy-rule';

const plan = MongoMigrationPlanner.prototype.plan;

MongoMigrationPlanner.prototype.plan = function checkedPlan(
  this: MongoMigrationPlanner,
  ...args: Parameters<typeof plan>
) {
  const result = plan.apply(this, args);
  if (result.kind === 'failure') expect(policyRuleBreaches(result.conflicts)).toEqual([]);
  return result;
};
