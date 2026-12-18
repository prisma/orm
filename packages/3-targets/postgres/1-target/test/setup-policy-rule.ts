import { policyRuleBreaches } from '@repo/test-utils/policy-rule';
import { timeouts } from '@repo/test-utils/timeouts';
import { beforeAll, expect } from 'vitest';

let wrapped = false;

beforeAll(async () => {
  if (wrapped) return;
  wrapped = true;
  const { PostgresMigrationPlanner } = await import('../src/core/migrations/planner');

  const plan = PostgresMigrationPlanner.prototype.plan;
  PostgresMigrationPlanner.prototype.plan = function checkedPlan(
    this: InstanceType<typeof PostgresMigrationPlanner>,
    ...args: Parameters<typeof plan>
  ) {
    const result = plan.apply(this, args);
    if (result.kind === 'failure') expect(policyRuleBreaches(result.conflicts)).toEqual([]);
    return result;
  };
}, timeouts.coldTransformImport);
