---
changes:
  - id: lints-and-budgets-middleware-removed
    summary: |
      `lints()`, `budgets()`, `LintsOptions` and `BudgetsOptions` are removed, with no replacement.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(?:lints|budgets|LintsOptions|BudgetsOptions)\b[^;]*\bfrom\s+[''"]@prisma/orm-(?:family-sql/runtime|(?:postgres|sqlite|mysql|mariadb)/family-runtime)[''"]'
  - id: lint-and-budget-error-codes-removed
    summary: |
      The `LINT.*` and `BUDGET.*` error codes are no longer raised or logged.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(?:LINT|BUDGET)\.[A-Z_]+\b'
  - id: select-all-intent-removed
    summary: |
      `SelectAst` no longer has `selectAllIntent` or `withSelectAllIntent()`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(?:withS|s)electAllIntent\b'
---

## lints-and-budgets-middleware-removed

Remove these names from imports and each `lints(…)` and `budgets(…)` call from `middleware` arrays. Remove a `middleware` option left empty, helpers that only built these middleware, and comments or README text that mention them or their settings.

## lint-and-budget-error-codes-removed

Remove code that handles or provokes these codes.

## select-all-intent-removed

Remove `selectAllIntent` keys, reads and `.withSelectAllIntent(…)` calls.
