---
changes:
  - id: planner-conflict-kind-is-a-code
    summary: |
      A migration planner writes the documented dotted code of a conflict's situation as its `kind`, such as `MIGRATION.STATEMENT_REFUSED`, for warnings and refusals alike. The CLI reports each warning under that code, and stops with an internal error, naming the kind, when a warning's kind is not a dotted code. `SqlPlannerConflictKind` now lists codes in place of names, such as `MIGRATION.CHANGE_CANNOT_BE_PLANNED` for `typeMismatch`, and a `SqlPlannerConflict`'s `kind` is typed `` `MIGRATION.${string}` ``, so `plannerFailure` takes only conflicts whose kind is a code. The CLI also stops with an internal error, naming the target, when a refusal's kind is not a dotted code.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bkind\s*:\s*[''"`](?:typeMismatch|nullabilityConflict|indexIncompatible|rlsPolicyIncompatible|foreignKeyConflict|missingButNonAdditive|unsupportedOperation|controlPolicySuppressedCall|tableNameCaseChanged|statementRefused|documentsNotRewritten|requiredFieldNotFilled|fieldFillRefused|fieldRemovalRefused|typeChangeRefused|policy-violation)[''"`]'
        - '\b(?:MigrationPlannerConflict|SqlPlannerConflict|SqlPlannerConflictKind|plannerFailure)\b'
---

## `planner-conflict-kind-is-a-code`

For every file matched by `detection`:

1. Where the code builds a `MigrationPlannerConflict` or `SqlPlannerConflict`, passes conflicts to `plannerFailure`, or compares a conflict's `kind`, write the code of the situation instead of its old name. The codes name the situation, not the object the change touches, which stays in `summary` and `location`:
   - an operation the operation policy leaves out, with `refusedOperationClass` set to its class: `MIGRATION.POLICY_VIOLATION`. A policy that leaves out `additive`, which every plan needs, is `MIGRATION.POLICY_VIOLATION` with no `refusedOperationClass`;
   - otherwise, a statement the user passed that is refused, with `refusedStatement` set: `MIGRATION.STATEMENT_REFUSED` (was `statementRefused`);
   - a name reserved for Prisma's own storage, or storage another contract space declares: `MIGRATION.CONTRACT_SPACE_VIOLATION`;
   - a required value-object field that stored objects may lack: `MIGRATION.REQUIRED_FIELD_NOT_FILLED` (was `nullabilityConflict`, or the warning `requiredFieldNotFilled`);
   - any other change the planner cannot make: `MIGRATION.CHANGE_CANNOT_BE_PLANNED` (was `typeMismatch`, `nullabilityConflict`, `indexIncompatible`, `rlsPolicyIncompatible`, `foreignKeyConflict`, `missingButNonAdditive`, `unsupportedOperation`, `fieldFillRefused`, `fieldRemovalRefused` or `typeChangeRefused`);
   - the warnings `controlPolicySuppressedCall`, `documentsNotRewritten` and `tableNameCaseChanged`: `MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY`, `MIGRATION.DOCUMENTS_NOT_REWRITTEN` and `MIGRATION.TABLE_NAME_CASE_CHANGED`.

   An input your planner cannot receive, such as a node kind it does not know, is a bug: throw an error instead of returning a conflict.
2. A planner of your own that raises a situation none of these codes names gives it a new code: `MIGRATION.` and the situation in upper snake case, documented where your package documents its errors. A warning whose `kind` is not a dotted code makes the CLI stop with an internal error.
3. Where the code read `meta.code` of a `MIGRATION.TABLE_NAME_CASE_CHANGED` conflict, read its `kind`: the conflict no longer carries `meta.code`.
