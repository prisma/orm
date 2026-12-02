# #31163 fix(sql-orm-client, sql-builder): refuse an INSERT past the target's bind-parameter limit with an ORM error

Author: Inf1mum. Base: `main`. Opened 2026-11-21, last push 2026-11-23. No reply from the team, here or on the issue.

## What it changes

Before sending an `INSERT`, the ORM (`addInsert`, and again in `Insert.execute` after parent keys are added) and the SQL builder (`InsertQueryImpl.buildAst`) count bind parameters and throw `ORM.ARGUMENT_INVALID` with `problem: 'too-many-bind-parameters'` past 65,535 on Postgres and MySQL.

## Evidence

- **Issue real, open, matching.** #30873 by s-ueno, open. Real: past 65,535 parameters `pg` truncates the 16-bit count and Postgres reports a misleading `SqlConnectionError`. The issue explicitly asks the maintainers to choose a direction first (split the insert, as Prisma 7 does, or a clear error), and names the open questions: atomicity of chunks, streaming, and where the limit lives ("a capability on the adapter seems like the natural home"). Nobody from the team answered.
- **Bug in current source.** `createAllGraph` builds one `INSERT` for all rows (`statement-graph/collection-graphs.ts`, `model-statements.ts:88-94` on `main`); nothing declares a bind-parameter limit.
- **Right layer: no.** The new `packages/2-sql-family/4-lanes/relational-core/src/bind-parameter-limit.ts` names targets in SQL-family code: `target === 'postgres' || target === 'mysql' ? 65_535`, `target === 'mysql' ? … : …`, and a `{ mysql: 'MySQL', postgres: 'PostgreSQL' }` display map. That is exactly what `.agents/rules/no-target-branches.mdc` forbids: the limit and the counting rule are target facts and belong in the adapter. It also checks only `INSERT`, in two lanes; an `UPDATE`, a `DELETE`, a raw query or a user's own large `IN` list overflow the same way. A check in one place every statement passes (the adapter or driver, which knows the limit and sees the final parameter list) would cover them all.
- **Test that fails without it.** `insert-bind-limit.test.ts` and new `builders.test.ts` cases use stub drivers (PGlite does not enforce the limit). Not executed; needs CI.
- **Step 6.** Partial, as above: other statement kinds and the raw lane are not covered.
- **Step 7.** Counts only; no value conversion.
- **Direction.** ADR 302 (Prisma 8 does not split a user's large `IN` list; the ORM splits only its own key lists) and ADR 003 (one query, one statement) lean towards "refuse with a clear error" over silent chunking for user-supplied rows, but no recorded decision covers `createAll()`. The issue asked us, and we did not answer.
- **Safety.** The `process.env['DATABASE_URL']` hit in the sweep is in a doc snippet, not code. Nothing else.

## Verdict: Blocked on us

Needs a direction call: does `createAll()` split rows, as in Prisma 7, or refuse with a clear error? If it refuses, the limit must come from the adapter, not from target names in the SQL lanes, and the check should cover every statement, not only `INSERT`.

## Recommendation for Will

Answer the issue: refuse with a clear error (consistent with ADR 302 and ADR 003), with the limit declared by each adapter and checked once where every statement passes. Then ask the contributor to move the check there; their tests and error text carry over.

## Draft reply (after the direction call)

Thank you for this, and for the careful issue behind it. We think a clear error before sending is the right behaviour, rather than splitting the rows, for the same reason we do not split a user's large `IN` list (ADR 302). The part we would like changed is where the limit lives. The SQL lanes must not name targets (`.agents/rules/no-target-branches.mdc`), so could each adapter declare its limit, and the check run once at the point every statement passes through? That also catches `UPDATE`, `DELETE` and raw SQL past the limit, not only `INSERT`. Your tests and error message should carry over mostly as they are.
