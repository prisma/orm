---
changes:
  - id: planner-warnings-have-own-codes
    summary: |
      The migration planner's warnings and conflicts are now named by documented codes. A warning of `db init`, `db update` or `migration plan` used to be a `MIGRATION.PLANNER_WARNING` diagnostic with its situation in `meta.kind`; it now has its own code, such as `MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY`, `MIGRATION.REQUIRED_FIELD_NOT_FILLED` or `MIGRATION.DOCUMENTS_NOT_REWRITTEN`, and `meta.kind` is gone. The `kind` of each conflict in `MIGRATION.PLANNING_FAILED`'s `meta.conflicts` changes from a name such as `statementRefused` to a code such as `MIGRATION.STATEMENT_REFUSED`. The codes name the situation, not the object: an operation the policy leaves out is `MIGRATION.POLICY_VIOLATION`, and a change the planner cannot make is `MIGRATION.CHANGE_CANNOT_BE_PLANNED`, whatever it touches. A first `migration plan` with nothing to create now fails with its own code, `MIGRATION.NOTHING_TO_CREATE`, in place of a `nothingToCreate` conflict.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,sh,bash,yml,yaml}"
      matches:
        - 'MIGRATION\.PLANNER_WARNING\b'
        - '\b(?:typeMismatch|nullabilityConflict|indexIncompatible|rlsPolicyIncompatible|foreignKeyConflict|missingButNonAdditive|unsupportedOperation|controlPolicySuppressedCall|tableNameCaseChanged|statementRefused|documentsNotRewritten|requiredFieldNotFilled|fieldFillRefused|fieldRemovalRefused|typeChangeRefused|policy-violation|nothingToCreate)\b'
---

## `planner-warnings-have-own-codes`

For every file matched by `detection`, find code that reads the planner's warnings or conflicts from the `--json` envelope of `db init`, `db update` or `migration plan`, or from the control client.

- Code that picks warnings by `code === 'MIGRATION.PLANNER_WARNING'`: to take every warning, select the diagnostics whose `severity` is `"warn"`; to react to one, compare the code with its own, for example `MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY`.
- Code that reads a warning's `meta.kind`: read its `code` instead. `meta` keeps `refusedOperationClass`, `refusedStatement` and `leaveOut`.
- Code that compares the `kind` of a conflict in `MIGRATION.PLANNING_FAILED`'s `meta.conflicts`, or of a planner result's `conflicts` or `warnings`, with a name: compare it with the code instead. Where the table gives two codes for a name, the conflict's fields tell them apart: a conflict that carries `refusedOperationClass` is `MIGRATION.POLICY_VIOLATION`.

| Name before | Code now |
| --- | --- |
| `typeMismatch`, `nullabilityConflict`, `indexIncompatible`, `rlsPolicyIncompatible`, `foreignKeyConflict`, `missingButNonAdditive` | `MIGRATION.POLICY_VIOLATION` when the conflict carries `refusedOperationClass`; otherwise `MIGRATION.CHANGE_CANNOT_BE_PLANNED`, except that `nullabilityConflict` with `meta.valueObjectField` is `MIGRATION.REQUIRED_FIELD_NOT_FILLED` |
| `unsupportedOperation` | `MIGRATION.CHANGE_CANNOT_BE_PLANNED`; `MIGRATION.CONTRACT_SPACE_VIOLATION` for a name reserved for Prisma's own storage, or a database extension that another space declares; `MIGRATION.POLICY_VIOLATION` when the policy leaves out `additive` or the conflict carries `refusedOperationClass` |
| `policy-violation` (MongoDB) | `MIGRATION.POLICY_VIOLATION`; `MIGRATION.CHANGE_CANNOT_BE_PLANNED` for a collection option MongoDB cannot change |
| `fieldFillRefused`, `fieldRemovalRefused`, `typeChangeRefused` | `MIGRATION.CHANGE_CANNOT_BE_PLANNED` |
| `controlPolicySuppressedCall` | `MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY` |
| `tableNameCaseChanged` | `MIGRATION.TABLE_NAME_CASE_CHANGED` |
| `statementRefused` | `MIGRATION.STATEMENT_REFUSED`; `MIGRATION.POLICY_VIOLATION` when the conflict carries `refusedOperationClass` |
| `documentsNotRewritten` | `MIGRATION.DOCUMENTS_NOT_REWRITTEN` |
| `requiredFieldNotFilled` | `MIGRATION.REQUIRED_FIELD_NOT_FILLED` |

`migration plan` with no earlier contract and nothing to create used to fail with `MIGRATION.PLANNING_FAILED`, whose message was `Migration planning failed`, whose `why` was `This contract describes nothing migration plan can create, so there is no first migration to plan.`, whose `fix` was the advice to run `prisma migration new`, and whose `meta.conflicts` held one conflict of kind `nothingToCreate`. It now fails with its own code, `MIGRATION.NOTHING_TO_CREATE`, at the same exit code: its message is that sentence, its `why` is the advice to run `prisma migration new`, and it has no `fix` and no `meta.conflicts`. Code that looked for that conflict compares the error's `code` instead, and code that read the advice from `fix` reads `why`.

The detection also matches these names where they mean something else; change only the comparisons described above.

```ts
// before
const warnings = envelope.diagnostics.filter((d) => d.code === 'MIGRATION.PLANNER_WARNING');
const suppressed = warnings.filter((d) => d.meta?.kind === 'controlPolicySuppressedCall');
// after
const warnings = envelope.diagnostics.filter((d) => d.severity === 'warn');
const suppressed = warnings.filter((d) => d.code === 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY');
```
