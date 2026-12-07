---
changes:
  - id: sql-expressions-in-parentheses
    summary: |
      The SQL Prisma renders puts each comparison, arithmetic expression, query operation, raw SQL expression, check for `NULL`, `NOT` and `EXISTS` in its own parentheses. A few queries that the database used to read with another grouping now return what they are built to. Running the `migration.ts` of an already applied migration now gives it a new hash.
---

# Comparisons, arithmetic, query operations, raw SQL expressions, checks for NULL, NOT and EXISTS render in parentheses

## `sql-expressions-in-parentheses`

On PostgreSQL, SQLite, MySQL and MariaDB, the SQL Prisma sends now puts each of these in its own pair of parentheses:

- a comparison built from a binary operator, such as `=`, `<>`, `>`, `LIKE` or `IN`, whether it comes from the ORM or from `fns.eq`, `fns.gt` and the like in the SQL query builder;
- an arithmetic expression from `fns.add`, `fns.subtract`, `fns.multiply`, `fns.divide` or `fns.integerDivide`;
- a query operation: a function a database package or an extension adds, such as `fns.ilike` or PostgreSQL's full-text search, whether called as `fns.ilike(f.title, pattern)` or as a method of a field;
- a check for `NULL`, such as `fns.eq(f.title, null)`, which renders `("post"."title" IS NULL)`;
- `NOT`, from the ORM's `not`;
- `EXISTS` and `NOT EXISTS`, from `fns.exists` and `fns.notExists` and from the ORM's relation filters;
- a raw SQL expression from `fns.raw`, which renders `(…)` around its text; a whole raw statement, from `db.raw.sql`, renders as written.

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

What a query returns does not change, except in the cases listed under "Results that are now right", below. Change code that compares the SQL text Prisma renders to a fixed text:

1. Find it: tests and snapshot files that hold rendered statements, which contain `SELECT `, `UPDATE `, `DELETE `, `INSERT ` or a clause such as `WHERE `, `ON `, `HAVING `, `SET ` or `ORDER BY `, and log filters that match statement text.
2. Run those tests. Each failure shows the statement as it renders now; make that the expected text, or regenerate the snapshots with your test runner (for Vitest, `vitest run -u`).

### Results that are now right

Before this release, these queries rendered SQL that the database read with another grouping than the query was built with; PostgreSQL already read them as built, except where a bullet names it. They now render the grouping they are built with, so they can return other rows or values than before. Nothing in your code has to change; find the queries each bullet names and check that their results are the ones you expect.

- **Raw SQL that holds `OR` or `AND`, or starts with `NOT`**, used as the operand of a comparison or as an argument of a query operation on every database, or compared with `null` on SQLite, MySQL and MariaDB. It was written without parentheses: `` fns.eq(fns.raw`"post"."draft" OR "post"."hidden"`.returns('pg/bool@1'), false) `` rendered `"post"."draft" OR "post"."hidden" = $1` and now renders `(("post"."draft" OR "post"."hidden") = $1)`. Search for `fns.raw` passed to `fns.eq`, `fns.ne`, `fns.gt` and the other comparisons, or to a query operation.
- **A comparison whose operand is another comparison or a check for `NULL`**, on SQLite, MySQL and MariaDB: `fns.eq(f.flag, fns.eq(f.n, null))` rendered `"post"."flag" = "post"."n" IS NULL`, read as `("post"."flag" = "post"."n") IS NULL`, and now renders `("post"."flag" = ("post"."n" IS NULL))`. Search for a comparison from `fns` passed to another one.
- **A check for `NULL` of `NOT EXISTS`**, on SQLite, MySQL and MariaDB: `fns.eq(fns.notExists(sub), null)` rendered `NOT EXISTS (…) IS NULL`, read as `NOT (EXISTS (…) IS NULL)`, and now renders `((NOT EXISTS (…)) IS NULL)`. Search for `fns.notExists` compared with `null`.
- **Ordering with `NULLS FIRST` or `NULLS LAST` on MySQL and MariaDB** by `NOT EXISTS` or by raw SQL. These databases have no such clause, so Prisma sorts first by `<sort expression> IS NULL`. For `fns.notExists(sub)` that key was `NOT EXISTS (…) IS NULL`, read as `NOT (EXISTS (…) IS NULL)`, and is now `((NOT EXISTS (…)) IS NULL)`; for raw SQL `a OR b` it was `a OR b IS NULL`, read as `a OR (b IS NULL)`, and is now `((a OR b) IS NULL)`. Search for `orderBy` with a `nulls` option on `fns.notExists` or `fns.raw`.

### Migrations

A migration's `ops.json` holds the SQL of the checks it runs before and after each step, and the `migrationHash` in its `migration.json` is computed over `ops.json`. Each database records the hash of every migration it has applied, in its ledger, the table of applied migrations that `prisma migration status` reads.

- Leave the files of existing migrations as they are. A migration written before this release still verifies, because its hash is computed from its stored files.
- Do not run the `migration.ts` of a migration that a database has applied. Running it writes `ops.json` with the new SQL, so the migration gets a new hash that no longer matches the one in that database's ledger.
- `prisma migration check` reports a migration whose files no longer match its hash, and may suggest running its `migration.ts` to write `migration.json` and `ops.json` again. If any database has applied that migration, or you cannot tell, restore the migration's folder from version control instead. `prisma migration status` shows which migrations a database has applied.
- A migration that no database has applied yet can be written again with `node <migration folder>/migration.ts`; it then gets a new hash.

Migrations you plan after upgrading need nothing: they are written with the new SQL from the start.
