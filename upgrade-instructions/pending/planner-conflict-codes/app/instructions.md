---
changes:
  - id: planner-warnings-have-own-codes
    summary: |
      The migration planner's warnings and conflicts are now named by documented codes. A warning of `db init`, `db update` or `migration plan` used to be a `MIGRATION.PLANNER_WARNING` diagnostic with its situation in `meta.kind`; it now has its own code, such as `MIGRATION.CONTROL_POLICY_SUPPRESSED_CALL`, `MIGRATION.REQUIRED_FIELD_NOT_FILLED` or `MIGRATION.DOCUMENTS_NOT_REWRITTEN`, and `meta.kind` is gone. The `kind` of each conflict in `MIGRATION.PLANNING_FAILED`'s `meta.conflicts` changes from a name such as `statementRefused` to a code such as `MIGRATION.STATEMENT_REFUSED`.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,sh,bash,yml,yaml}"
      matches:
        - 'MIGRATION\.PLANNER_WARNING\b'
        - '\b(?:typeMismatch|nullabilityConflict|indexIncompatible|rlsPolicyIncompatible|foreignKeyConflict|missingButNonAdditive|unsupportedOperation|controlPolicySuppressedCall|tableNameCaseChanged|statementRefused|documentsNotRewritten|requiredFieldNotFilled|fieldFillRefused|fieldRemovalRefused|typeChangeRefused)\b'
---

## `planner-warnings-have-own-codes`

For every file matched by `detection`, find code that reads the planner's warnings or conflicts from the `--json` envelope of `db init`, `db update` or `migration plan`, or from the control client.

- Code that picks warnings by `code === 'MIGRATION.PLANNER_WARNING'`: to take every warning, select the diagnostics whose `severity` is `"warn"`; to react to one, compare the code with its own, for example `MIGRATION.CONTROL_POLICY_SUPPRESSED_CALL`.
- Code that reads a warning's `meta.kind`: read its `code` instead. `meta` keeps `refusedOperationClass`, `refusedStatement` and `leaveOut`.
- Code that compares the `kind` of a conflict in `MIGRATION.PLANNING_FAILED`'s `meta.conflicts`, or of a planner result's `conflicts` or `warnings`, with a name: compare it with the code instead.

| Name before | Code now |
| --- | --- |
| `typeMismatch` | `MIGRATION.TYPE_MISMATCH` |
| `nullabilityConflict` | `MIGRATION.NULLABILITY_CONFLICT` |
| `indexIncompatible` | `MIGRATION.INDEX_INCOMPATIBLE` |
| `rlsPolicyIncompatible` | `MIGRATION.RLS_POLICY_INCOMPATIBLE` |
| `foreignKeyConflict` | `MIGRATION.FOREIGN_KEY_CONFLICT` |
| `missingButNonAdditive` | `MIGRATION.MISSING_BUT_NON_ADDITIVE` |
| `unsupportedOperation` | `MIGRATION.UNSUPPORTED_OPERATION` |
| `controlPolicySuppressedCall` | `MIGRATION.CONTROL_POLICY_SUPPRESSED_CALL` |
| `tableNameCaseChanged` | `MIGRATION.TABLE_NAME_CASE_CHANGED` |
| `statementRefused` | `MIGRATION.STATEMENT_REFUSED` |
| `documentsNotRewritten` | `MIGRATION.DOCUMENTS_NOT_REWRITTEN` |
| `requiredFieldNotFilled` | `MIGRATION.REQUIRED_FIELD_NOT_FILLED` |
| `fieldFillRefused` | `MIGRATION.FIELD_FILL_REFUSED` |
| `fieldRemovalRefused` | `MIGRATION.FIELD_REMOVAL_REFUSED` |
| `typeChangeRefused` | `MIGRATION.TYPE_CHANGE_REFUSED` |

The detection also matches these names where they mean something else; change only the comparisons described above.

```ts
// before
const warnings = envelope.diagnostics.filter((d) => d.code === 'MIGRATION.PLANNER_WARNING');
const suppressed = warnings.filter((d) => d.meta?.kind === 'controlPolicySuppressedCall');
// after
const warnings = envelope.diagnostics.filter((d) => d.severity === 'warn');
const suppressed = warnings.filter((d) => d.code === 'MIGRATION.CONTROL_POLICY_SUPPRESSED_CALL');
```
