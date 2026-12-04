---
changes:
  - id: sql-expressions-in-parentheses
    summary: |
      The SQL Prisma renders puts each comparison, arithmetic expression, query operation, check for `NULL`, `NOT` and `EXISTS` in its own parentheses, raw SQL under `NOT`, or on PostgreSQL under a check for `NULL`, loses the parentheses Prisma put around it, and running the `migration.ts` of an already applied migration now gives it a new hash.
---

# Comparisons, arithmetic, query operations, checks for NULL, NOT and EXISTS render in parentheses

## `sql-expressions-in-parentheses`

On PostgreSQL, SQLite, MySQL and MariaDB, the SQL Prisma sends now puts each of these in its own pair of parentheses:

- a comparison built from a binary operator, such as `=`, `<>`, `>`, `LIKE` or `IN`, whether it comes from the ORM or from `fns.eq`, `fns.gt` and the like in the SQL query builder;
- an arithmetic expression from `fns.add`, `fns.subtract`, `fns.multiply`, `fns.divide` or `fns.integerDivide`;
- a query operation: a function a database package or an extension adds, such as `fns.ilike` or PostgreSQL's full-text search, whether called as `fns.ilike(f.title, pattern)` or as a method of a field;
- a check for `NULL`, such as `fns.eq(f.title, null)`, which renders `("post"."title" IS NULL)`;
- `NOT`, from the ORM's `not`;
- `EXISTS` and `NOT EXISTS`, from `fns.exists` and `fns.notExists` and from the ORM's relation filters.

Each of these expressions gets one pair of its own, also when it is part of a larger expression, such as a comparison inside `AND`. `NOT` adds no pair around its operand: an operand that renders in its own parentheses keeps them, so `NOT` of a comparison renders `(NOT ("post"."id" = $1))`, and `NOT` of a boolean column renders `(NOT "post"."draft")`. A group of conditions joined by `AND` or `OR` keeps the parentheses it already had around the whole group (see the `AND` row below), also when the group holds a single condition, so `where((f, fns) => fns.and(fns.eq(f.id, id)))` renders `WHERE (("post"."id" = $1))`. This SQL does not change:

- an `IN` with an empty list, which renders `FALSE`;
- the join the ORM writes between a model and the table of one of its variants (a model that stores some fields in a second table) on a one-column primary key.

| Database | Query | Before | After |
|---|---|---|---|
| PostgreSQL | `where((f, fns) => fns.eq(f.id, id))` | `WHERE "post"."id" = $1` | `WHERE ("post"."id" = $1)` |
| PostgreSQL | `where((f, fns) => fns.and(fns.eq(f.id, id), fns.gt(f.views, 10)))` | `WHERE ("post"."id" = $1 AND "post"."views" > $2)` | `WHERE (("post"."id" = $1) AND ("post"."views" > $2))` |
| PostgreSQL | `where((f, fns) => fns.ilike(f.title, pattern))` | `WHERE "post"."title" ILIKE $1` | `WHERE ("post"."title" ILIKE $1)` |
| SQLite | `where((f, fns) => fns.eq(f.id, id))` | `WHERE "post"."id" = ?1` | `WHERE ("post"."id" = ?1)` |
| MySQL, MariaDB | `where((f, fns) => fns.eq(f.id, id))` | ``WHERE `post`.`id` = ?1`` | ``WHERE (`post`.`id` = ?1)`` |
| PostgreSQL | `where((f, fns) => fns.eq(f.title, null))` | `WHERE "post"."title" IS NULL` | `WHERE ("post"."title" IS NULL)` |
| PostgreSQL | `where((f, fns) => fns.exists(sub))` | `WHERE EXISTS (SELECT …)` | `WHERE (EXISTS (SELECT …))` |
| PostgreSQL | `where((p) => not(p.views.gt(10)))` in the ORM | `WHERE NOT ("post"."views" > $1)` | `WHERE (NOT ("post"."views" > $1))` |

What a query returns does not change, except in the two cases described below the steps: raw SQL under `NOT` or under a PostgreSQL check for `NULL`, and `NOT` under a check for `NULL` or a comparison on SQLite, MySQL and MariaDB. Change code that compares the SQL text Prisma renders to a fixed text:

1. Find it: tests and snapshot files that hold rendered statements, which contain `SELECT `, `UPDATE `, `DELETE `, `INSERT ` or a clause such as `WHERE `, `ON `, `HAVING `, `SET ` or `ORDER BY `, and log filters that match statement text.
2. Run those tests. Each failure shows the statement as it renders now; make that the expected text, or regenerate the snapshots with your test runner (for Vitest, `vitest run -u`).

Raw SQL from `fns.raw` is not changed: used as an operand of a comparison or of an arithmetic expression it is rendered as written, and only the expression around it gets the new pair, so `` fns.raw`1 + 1` `` is not grouped: `` fns.multiply(f.views, fns.raw`1 + 1`.returns('pg/int4@1')) `` renders `("post"."views" * 1 + 1)`. Put parentheses into raw SQL where its grouping matters: `` fns.raw`(1 + 1)`.returns('pg/int4@1') ``.

Raw SQL that is the operand of `NOT`, or on PostgreSQL of a check for `NULL`, used to be put in parentheses and is now rendered as written too. Raw SQL under `NOT` that holds `AND` or `OR`, and raw SQL under a PostgreSQL check for `NULL` that holds `AND`, `OR`, `NOT` or a comparison, now groups differently and can return other rows: `not` of `` fns.raw`"post"."draft" OR "post"."hidden"`.returns('pg/bool@1') `` rendered `NOT ("post"."draft" OR "post"."hidden")` and now renders `(NOT "post"."draft" OR "post"."hidden")`. Search your code for raw SQL passed to the ORM's `not`, and on PostgreSQL for raw SQL compared with `null` through `fns.eq` or `fns.ne`, and put its text in parentheses: `` fns.raw`("post"."draft" OR "post"."hidden")`.returns('pg/bool@1') ``.

On SQLite, MySQL and MariaDB, `NOT` and `NOT EXISTS` used to render without parentheses of their own as the operand of a check for `NULL` or the left operand of `>`, `<`, `>=` or `<=`, so `fns.eq(fns.notExists(sub), null)` rendered `NOT EXISTS (…) IS NULL`, which these databases read as `NOT (EXISTS (…) IS NULL)`. It now renders `((NOT EXISTS (…)) IS NULL)`, as the query is written, and can return other rows than before.

### Migrations

A migration's `ops.json` holds the SQL of the checks it runs before and after each step, and the `migrationHash` in its `migration.json` is computed over `ops.json`. Each database records the hash of every migration it has applied, in its ledger, the table of applied migrations that `prisma migration status` reads.

- Leave the files of existing migrations as they are. A migration written before this release still verifies, because its hash is computed from its stored files.
- Do not run the `migration.ts` of a migration that a database has applied. Running it writes `ops.json` with the new SQL, so the migration gets a new hash that no longer matches the one in that database's ledger.
- `prisma migration check` reports a migration whose files no longer match its hash, and may suggest running its `migration.ts` to write `migration.json` and `ops.json` again. If any database has applied that migration, or you cannot tell, restore the migration's folder from version control instead. `prisma migration status` shows which migrations a database has applied.
- A migration that no database has applied yet can be written again with `node <migration folder>/migration.ts`; it then gets a new hash.

Migrations you plan after upgrading need nothing: they are written with the new SQL from the start.
