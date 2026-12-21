import { ifDefined } from '@internal/utils/defined';
import { type } from 'arktype';
import type {
  DeclaredPoliciesReport,
  RefPoliciesResult,
} from '../../control-api/operations/ref-policies';
import { POLICY_SETTINGS, type PolicyEffect } from '../../utils/policy-settings';
import {
  type DeclaredPoliciesOutput,
  declaredPoliciesOf,
  declaredPoliciesOutput,
  everyValueOf,
  openSet,
  refNameOutput,
  refOutput,
} from './shapes';

export const migrationRefListOutput = type({ refs: refOutput.array() });
export type MigrationRefListOutput = typeof migrationRefListOutput.infer;

export const migrationRefSetOutput = type({
  ref: refOutput,
  addedInvariants: type('string[]').describe(
    'Invariants the other ref required that this ref did not; empty unless the contract was given as a ref',
  ),
});
export type MigrationRefSetOutput = typeof migrationRefSetOutput.infer;

export const migrationRefDeleteOutput = type({ ref: refNameOutput });
export type MigrationRefDeleteOutput = typeof migrationRefDeleteOutput.infer;

export const migrationRefInvariantAddOutput = type({
  ref: refNameOutput,
  invariants: type('string[]').describe('The invariants the ref requires after the command'),
  added: 'string[]',
});
export type MigrationRefInvariantAddOutput = typeof migrationRefInvariantAddOutput.infer;

export const migrationRefInvariantDeleteOutput = type({
  ref: refNameOutput,
  invariants: type('string[]').describe('The invariants the ref requires after the command'),
  deleted: 'string[]',
});
export type MigrationRefInvariantDeleteOutput = typeof migrationRefInvariantDeleteOutput.infer;

const policyValueOutput = type('string | string[]');

const POLICY_EFFECTS = everyValueOf<PolicyEffect>()(['tightens', 'loosens', 'unchanged']);

/** A setting a command changed in a ref's declaration; `before` or `after` is absent where the ref declared nothing. */
const policyChangeOutput = type({
  setting: openSet(POLICY_SETTINGS),
  'before?': policyValueOutput,
  'after?': policyValueOutput,
  effect: type
    .enumerated(...POLICY_EFFECTS)
    .describe('What the change does to the policy in effect'),
});

export const migrationRefPolicyShowOutput = type({
  ref: refNameOutput,
  policies: declaredPoliciesOutput,
});
export type MigrationRefPolicyShowOutput = typeof migrationRefPolicyShowOutput.infer;

export const migrationRefPolicyEditOutput = migrationRefPolicyShowOutput.and({
  changes: policyChangeOutput.array(),
});
export type MigrationRefPolicyEditOutput = typeof migrationRefPolicyEditOutput.infer;

function policyValueOf(value: string | readonly string[] | null): string | string[] | undefined {
  if (value === null) return undefined;
  return typeof value === 'string' ? value : [...value];
}

/** What a ref declares, with every undeclared setting left out. */
function declaredPoliciesOfReport(report: DeclaredPoliciesReport): DeclaredPoliciesOutput {
  const dataLoss = report.dataProtection.dataLoss ?? undefined;
  const accessWidening = report.dataProtection.accessWidening ?? undefined;
  return declaredPoliciesOf({
    ...ifDefined('change', report.change ?? undefined),
    ...ifDefined(
      'dataProtection',
      dataLoss === undefined && accessWidening === undefined
        ? undefined
        : { ...ifDefined('dataLoss', dataLoss), ...ifDefined('accessWidening', accessWidening) },
    ),
  });
}

export function refPolicyShowOutputOf(result: RefPoliciesResult): MigrationRefPolicyShowOutput {
  return { ref: { name: result.ref }, policies: declaredPoliciesOfReport(result.policies) };
}

export function refPolicyEditOutputOf(result: RefPoliciesResult): MigrationRefPolicyEditOutput {
  return {
    ...refPolicyShowOutputOf(result),
    changes: result.changes.map((change) => ({
      setting: change.setting,
      ...ifDefined('before', policyValueOf(change.before)),
      ...ifDefined('after', policyValueOf(change.after)),
      effect: change.effect,
    })),
  };
}
