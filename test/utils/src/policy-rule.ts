const ADDITIVE_REQUIRED = 'Migration planner requires additive operations be allowed';

interface RuleConflict {
  readonly kind: string;
  readonly summary: string;
  readonly refusedOperationClass?: unknown;
}

function isAdditiveRequired(conflict: RuleConflict): boolean {
  return (
    conflict.summary === ADDITIVE_REQUIRED &&
    conflict.kind === 'MIGRATION.POLICY_VIOLATION' &&
    conflict.refusedOperationClass === undefined
  );
}

/** The conflicts that break the rule: `refusedOperationClass` is set exactly when the code is `MIGRATION.POLICY_VIOLATION`, except the "requires additive operations" check. */
export function policyRuleBreaches<T extends RuleConflict>(conflicts: readonly T[]): readonly T[] {
  return conflicts.filter(
    (conflict) =>
      !isAdditiveRequired(conflict) &&
      (conflict.kind === 'MIGRATION.POLICY_VIOLATION') !==
        (conflict.refusedOperationClass !== undefined),
  );
}
