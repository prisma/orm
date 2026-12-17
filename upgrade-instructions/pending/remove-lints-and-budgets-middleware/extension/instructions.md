---
changes:
  - id: lints-and-budgets-middleware-removed
    summary: |
      The `lints()` and `budgets()` middleware and their option types `LintsOptions` and `BudgetsOptions` are removed from `@prisma/orm-family-sql/runtime` and from the `family-runtime` path of each SQL target package, with no replacement; an import of any of them no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(?:lints|budgets|LintsOptions|BudgetsOptions)\b[^;]*\bfrom\s+[''"]@prisma/orm-(?:family-sql/runtime|(?:postgres|sqlite|mysql|mariadb)/family-runtime)[''"]'
  - id: lint-and-budget-error-codes-removed
    summary: |
      The runtime no longer raises or logs the error codes `LINT.SELECT_STAR`, `LINT.NO_LIMIT`, `LINT.DELETE_WITHOUT_WHERE`, `LINT.UPDATE_WITHOUT_WHERE`, `LINT.READ_ONLY_MUTATION`, `BUDGET.ROWS_EXCEEDED` and `BUDGET.TIME_EXCEEDED`; code that checks for them never matches.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(?:LINT|BUDGET)\.[A-Z_]+\b'
  - id: select-all-intent-removed
    summary: |
      `SelectAst` from `@prisma/orm-family-sql/relational-core` and `@prisma/orm-family-sql/relational-core/ast` no longer has the `selectAllIntent` property or the `withSelectAllIntent()` method, and `SelectAstOptions` no longer has a `selectAllIntent` key; only `lints()` read it.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(?:withS|s)electAllIntent\b'
---

# The `lints()` and `budgets()` middleware are removed

`lints()`, `budgets()`, `LintsOptions` and `BudgetsOptions` are no longer exported from `@prisma/orm-family-sql/runtime` or from `@prisma/orm-postgres/family-runtime`, `@prisma/orm-sqlite/family-runtime`, `@prisma/orm-mysql/family-runtime` and `@prisma/orm-mariadb/family-runtime`. Nothing replaces them.

## lints-and-budgets-middleware-removed

Remove `lints`, `budgets`, `LintsOptions` and `BudgetsOptions` from the import, and delete the import when nothing else is left in it; when only types are left, make it an `import type`. Remove each `lints(…)` and `budgets(…)` call from the `middleware` array passed to `postgres()`, `postgresServerless()`, `sqlite()`, `mysql()`, `mariadb()` or `supabase()`. When the array is then empty, remove the `middleware` option, also where a README or comment shows it in the call. When a helper function only built those middleware, remove the helper and the options that called it. Remove `lints` and `budgets` from comments and READMEs that list the middleware a client runs, and remove references to their settings, such as a comment that sizes something to a `maxRows` or `tableRows` value.

Before:

```ts
import { budgets, lints } from '@prisma/orm-postgres/family-runtime';

export const db = postgres({
  contract,
  middleware: [createCacheMiddleware(), lints(), budgets({ maxRows: 10_000 })],
});
```

After:

```ts
export const db = postgres({
  contract,
  middleware: [createCacheMiddleware()],
});
```

A check that the removed middleware performed, such as refusing a `DELETE` with no `WHERE`, is now a middleware you write yourself: its `beforeEncode(plan, ctx)` hook receives each statement's plan, can throw to stop it, and can call `ctx.log.warn` to report it.

## lint-and-budget-error-codes-removed

Code that handles an error whose `code` is one of `LINT.SELECT_STAR`, `LINT.NO_LIMIT`, `LINT.DELETE_WITHOUT_WHERE`, `LINT.UPDATE_WITHOUT_WHERE`, `LINT.READ_ONLY_MUTATION`, `BUDGET.ROWS_EXCEEDED` or `BUDGET.TIME_EXCEEDED`, or a log event with one of these codes, never runs. Remove that branch, and remove code whose only purpose was to provoke one of these errors.

## select-all-intent-removed

Remove the `selectAllIntent` key from each object passed to `new SelectAst(…)` or typed as `SelectAstOptions`, remove each `.withSelectAllIntent(…)` call from a chain of `SelectAst` methods, and remove each read of `selectAllIntent` from a `SelectAst`, including `selectAllIntent` keys in an expected object or snapshot of a `SelectAst`. Nothing replaces it: a select whose projection lists every column of a table is not marked as such.

Before:

```ts
const ast = SelectAst.from(TableSource.named('user'))
  .withProjection(projection)
  .withSelectAllIntent({ table: 'user' });
```

After:

```ts
const ast = SelectAst.from(TableSource.named('user')).withProjection(projection);
```
