---
changes:
  - id: planner-conflict-kind-is-a-code
    summary: |
      A migration planner writes the documented dotted code of a conflict's situation as its `kind`, such as `MIGRATION.STATEMENT_REFUSED`, for warnings and refusals alike. The CLI reports each warning under that code, and stops with an internal error, naming the kind, when a warning's kind is not a dotted code. `SqlPlannerConflictKind` now lists codes in place of names, such as `MIGRATION.TYPE_MISMATCH` for `typeMismatch`, and a `SqlPlannerConflict`'s `kind` is typed `` `MIGRATION.${string}` ``, so `plannerFailure` takes only conflicts whose kind is a code. The CLI also stops with an internal error naming the target when a refusal's conflict has such a kind.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bkind\s*:\s*[''"`](?:typeMismatch|nullabilityConflict|indexIncompatible|rlsPolicyIncompatible|foreignKeyConflict|missingButNonAdditive|unsupportedOperation|controlPolicySuppressedCall|tableNameCaseChanged|statementRefused|documentsNotRewritten|requiredFieldNotFilled|fieldFillRefused|fieldRemovalRefused|typeChangeRefused)[''"`]'
        - '\b(?:MigrationPlannerConflict|SqlPlannerConflict|SqlPlannerConflictKind|plannerFailure)\b'
---

## `planner-conflict-kind-is-a-code`

For every file matched by `detection`:

1. Where the code builds a `MigrationPlannerConflict` or `SqlPlannerConflict`, passes conflicts to `plannerFailure`, or compares a conflict's `kind`, write the code of the situation instead of its old name: `typeMismatch` becomes `MIGRATION.TYPE_MISMATCH`, `nullabilityConflict` `MIGRATION.NULLABILITY_CONFLICT`, `indexIncompatible` `MIGRATION.INDEX_INCOMPATIBLE`, `rlsPolicyIncompatible` `MIGRATION.RLS_POLICY_INCOMPATIBLE`, `foreignKeyConflict` `MIGRATION.FOREIGN_KEY_CONFLICT`, `missingButNonAdditive` `MIGRATION.MISSING_BUT_NON_ADDITIVE`, `unsupportedOperation` `MIGRATION.UNSUPPORTED_OPERATION`, `controlPolicySuppressedCall` `MIGRATION.CONTROL_POLICY_SUPPRESSED_CALL`, `tableNameCaseChanged` `MIGRATION.TABLE_NAME_CASE_CHANGED`, `statementRefused` `MIGRATION.STATEMENT_REFUSED`, `documentsNotRewritten` `MIGRATION.DOCUMENTS_NOT_REWRITTEN`, `requiredFieldNotFilled` `MIGRATION.REQUIRED_FIELD_NOT_FILLED`, `fieldFillRefused` `MIGRATION.FIELD_FILL_REFUSED`, `fieldRemovalRefused` `MIGRATION.FIELD_REMOVAL_REFUSED`, and `typeChangeRefused` `MIGRATION.TYPE_CHANGE_REFUSED`.
2. A planner of your own that raises a situation none of these codes names gives it a new code: `MIGRATION.` and the situation in upper snake case, documented where your package documents its errors. A warning whose `kind` is not a dotted code makes the CLI stop with an internal error.
3. Where the code read `meta.code` of a `MIGRATION.TABLE_NAME_CASE_CHANGED` conflict, read its `kind`: the conflict no longer carries `meta.code`.
