---
changes:
  - id: lints-and-budgets-middleware-removed
    summary: |
      `lints()`, `budgets()`, `LintsOptions` and `BudgetsOptions` are removed, with no replacement.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(?:lints|budgets|LintsOptions|BudgetsOptions)\b[^;]*\bfrom\s+[''"]@prisma/orm-(?:family-sql/runtime|(?:postgres|sqlite|mysql|mariadb)/family-runtime)[''"]'
  - id: lint-and-budget-error-codes-removed
    summary: |
      The `lints()` and `budgets()` error codes `LINT.SELECT_STAR`, `LINT.NO_LIMIT`, `LINT.DELETE_WITHOUT_WHERE`, `LINT.UPDATE_WITHOUT_WHERE`, `LINT.READ_ONLY_MUTATION`, `BUDGET.ROWS_EXCEEDED` and `BUDGET.TIME_EXCEEDED` are no longer raised or logged.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(?:LINT|BUDGET)\.[A-Z_]+\b'
  - id: select-all-intent-removed
    summary: |
      `SelectAst` no longer has `selectAllIntent` or `withSelectAllIntent()`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(?:withS|s)electAllIntent\b'
---

## lints-and-budgets-middleware-removed

Remove these names from imports, each `lints(…)` and `budgets(…)` call, and each use of a value one of those calls returned, such as an entry in a `middleware` array. Remove a `middleware` option left empty, helpers that only built these middleware, and comments or README text that mention them or their settings.

## lint-and-budget-error-codes-removed

Remove code that handles these codes, and code whose only purpose is to trigger them. Keep a query that used to trigger one, and keep handling of a code your own middleware raises.

## select-all-intent-removed

Remove `selectAllIntent` keys, reads and `.withSelectAllIntent(…)` calls.
