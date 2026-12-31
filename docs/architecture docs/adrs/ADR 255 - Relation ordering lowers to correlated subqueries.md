---
type: ADR
title: "Relation ordering lowers to correlated subqueries"
description: "In the SQL ORM, `orderBy` can use a field of a to-one relation or the `count(predicate?)` of a to-many relation. Each becomes a subquery in `ORDER BY`, so rows never multiply. If the contract has no index that finds the related rows, they are instead counted in one step for all rows, in a `WITH` query that the statement joins. `nulls: 'first' | 'last'` places nulls, and an adapter may never drop it. `cursor()` refuses orders that aren't plain columns or set `nulls`, and `distinctOn()` refuses expressions among its leading orders."
x-belongs-to: "/design/subjects/queries.md"
---

# ADR 255 — Relation ordering lowers to correlated subqueries

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Queries](../../design/subjects/queries.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-09-24
**Builds on:** [ADR 121 — Contract.d.ts structure and relation typing](ADR%20121%20-%20Contract.d.ts%20structure%20and%20relation%20typing.md), [ADR 175 — Shared ORM Collection interface](ADR%20175%20-%20Shared%20ORM%20Collection%20interface.md)

---

## At a glance

This ADR covers the SQL ORM only; the Mongo ORM's `orderBy` has a different shape. Inside a SQL ORM `orderBy`, a to-one relation exposes the related model's orderable fields and a to-many relation exposes `count(predicate?)`:

```ts
collection.orderBy([(post) => post.author.name.asc(), (post) => post.id.asc()]);
collection.orderBy((user) => user.posts.count((post) => post.views.gt(10)).desc());
collection.orderBy((user) => user.tags.count().asc());
collection.orderBy((user) => user.invitedBy.name.desc({ nulls: 'last' }));
```

Each relation order is a correlated scalar subquery in the `ORDER BY`, with one exception below. On Postgres, with an index on each foreign key, the four calls render as:

```sql
SELECT "posts"."id" AS "id" FROM "public"."posts" ORDER BY (SELECT "users"."name" AS "name" FROM "public"."users" WHERE "users"."id" = "posts"."user_id") ASC, "posts"."id" ASC

SELECT "users"."id" AS "id" FROM "public"."users" ORDER BY (SELECT COUNT(*) AS "count" FROM "public"."posts" WHERE ("posts"."user_id" = "users"."id" AND "posts"."views" > $1)) DESC

SELECT "users"."id" AS "id" FROM "public"."users" ORDER BY (SELECT COUNT(*) AS "count" FROM "public"."tags" INNER JOIN "public"."user_tags" ON "user_tags"."tag_id" = "tags"."id" WHERE "user_tags"."user_id" = "users"."id") ASC

SELECT "users"."id" AS "id" FROM "public"."users" ORDER BY (SELECT "users_2"."name" AS "name" FROM "public"."users" AS "users_2" WHERE "users_2"."id" = "users"."invited_by_id") DESC NULLS LAST
```

Without an index that finds a user's posts, the subquery of `user.posts.count(…)` reads the whole table of posts once for each user. If the contract has no such index, the ORM therefore usually sends a statement that counts the posts of all users in one step and joins the counts:

```sql
WITH "__prisma_counts_0" AS MATERIALIZED (
  SELECT "users"."id" AS "__prisma_key_0", COUNT(*) AS "__prisma_count"
  FROM "public"."posts" INNER JOIN "public"."users" ON ("posts"."user_id" = "users"."id")
  WHERE "posts"."views" > $1
  GROUP BY "users"."id"
)
SELECT "users"."id" AS "id" FROM "public"."users"
LEFT JOIN "__prisma_counts_0" ON ("__prisma_counts_0"."__prisma_key_0" = "users"."id")
ORDER BY CASE WHEN "__prisma_counts_0"."__prisma_count" IS NULL THEN 0 ELSE "__prisma_counts_0"."__prisma_count" END DESC
```

`MATERIALIZED` makes PostgreSQL and SQLite count only once. MySQL and MariaDB have no such keyword.

## Decision

**Relation orders are built from the relation's join metadata, as subqueries.** The one exception is a count that is joined, described below. A to-one field order projects the related column; a count order projects `count(*)`. Both correlate to the outer row with the same join predicate `some` / `every` / `none` build for their `EXISTS` subqueries, including the junction join for an `N:M` relation and the inner-table alias for a self-relation. A count predicate is bound exactly as a `some` predicate is. The ORM chooses between a field and a count from the relation's contract cardinality (`1:1` / `N:1` versus `1:N` / `N:M`), never from the target. A to-many relation offers no fields because a field of many rows needs a reducer to become one value; a to-one relation offers no `count` because its count is 0 or 1, which `some()` already expresses.

**The count is the plain aggregate.** The subquery projects `count(*)` even where the target's aggregate registry declares a lowering for projected counts (SQLite renders projected counts as text). `ORDER BY` compares the value inside the database, where a text rendering would sort `'10'` before `'9'`. A plain `COUNT(*)` always orders numerically, joined or not, so every to-many relation offers `count`.

**A count that no index of the contract serves is joined.** The columns that lead to the outer row are `posts.user_id` in the example, and those of the junction table in an `N:M` relation, such as `user_tags.user_id`. If no index, primary key or unique constraint of their table begins with one of them, the ORM sends the `WITH` statement above instead of the subquery.

- The counts are those of the subquery, because the related rows are matched with the outer rows by the same condition. Grouping by `posts.user_id` alone would be faster, but it can give wrong counts. For example, if that column is `citext` and `users.id` is `text`, it would count the posts of `a` and `A` together.
- An outer row comes back once, because the counts are grouped by a key of the outer table that a primary key or unique constraint makes unique.
- An outer row without a count orders as 0.
- If the query has a filter, the inner query repeats it, so that only the related rows of the rows it keeps are counted: `WHERE "users"."id" IN (SELECT "users"."id" AS "__prisma_key_0" FROM "public"."users" WHERE …)`.
- The choice follows from the contract, the query and the middleware, and never from what the database has ([ADR 164](ADR%20164%20-%20Repository%20Layer.md)). A partial index counts as an index, although it may not serve the count. On MySQL and MariaDB a foreign key counts as one, because InnoDB makes an index for it.

The subquery stays in these cases:

- The filter names one row by a primary key or unique constraint. A prepared statement that names the row by a parameter gets the joined form, which changes little for one row.
- The filter holds raw SQL, a function call, an operation such as `ilike`, or a subquery with a limit. The `WITH` query repeats the filter, and `random() < 0.5` would keep other rows there than in the main query. The ORM doesn't know which functions and operations always give the same answer, so it takes none of them for granted.
- The predicate of the count holds raw SQL, which may refer to the outer row, or middleware added a column without its table to it.
- The query has `distinct()`, `distinctOn()` or a row lock, or the order stands inside an include or under an aggregate. The ORM doesn't build the joined form for these. Where an include is a statement of its own ([ADR 164](ADR%20164%20-%20Repository%20Layer.md)), as on MariaDB, that statement can have joined counts.
- No primary key or unique constraint consists only of columns of the outer table that the relation uses. Two outer rows could then have the same key.
- A middleware has a hook that receives the plan that is sent, as the cache middleware does ([ADR 271](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md#the-tree-that-is-sent)).

An index on the columns that lead to the outer row makes each count cheap in all of them.

**Null placement is AST data.** `OrderByItem` carries `nulls: 'first' | 'last' | undefined`. Each SQL adapter renders `NULLS FIRST` / `NULLS LAST` after the direction in query, window and aggregate `ORDER BY`. `reverse()` flips `nulls` along with the direction. An item without `nulls` renders no null-placement suffix, so the database default applies. `OrderByItem` refuses any other direction or placement at construction, and adapters render both from fixed tables, so no caller-supplied string reaches the SQL. An adapter for a dialect without native `NULLS FIRST` / `NULLS LAST` must emulate the placement, for example with a leading `expr IS NULL` key, and must not drop it. `withExpr(expr)` rebuilds an item around a new expression with the same direction and placement.

**Cursor and DISTINCT ON refuse orders they cannot key on.** A keyset needs a cursor value for every order axis, and a cursor value exists only for a plain column. `cursor()` therefore throws `ORM.ARGUMENT_INVALID`, naming the `orderBy` position, for any active order that is not a column of the model (a relation field, a count, an extension-operation result) or that sets `nulls` (a null-aware comparison is not built). The keyset builder makes the same check when the query is planned, so an order added after `cursor()` is refused too. Postgres requires the leading `ORDER BY` items to match the `DISTINCT ON` expressions, so `distinctOn()` and every plan builder that applies `DISTINCT ON` refuse an expression order among the first N items, where N is the number of `distinctOn` columns. Later items only choose which row represents each group and may be any expression. The checks are `assertCursorCompatibleOrder` and `assertDistinctOnCompatibleOrder`.

## Why

The database evaluates a count for every row that the filter keeps, because it has to know all counts before it can sort. With an index on the key that is cheap. Without one, each count reads the whole related table: in a trial on PostgreSQL with 5,000 customers and 100,000 orders, listing the 50 customers with the most orders took 12.1 s, and 25 ms with the counts joined. An index on a foreign key is optional ([ADR 161](ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md)), and applications that come from Prisma 7 often have none, because its migrations did not add one.

The relation filters build correlated subqueries from the contract's relation metadata. Ordering by a relation needs the same correlation, projected as a value instead of tested for existence, so it reuses that construction (`correlateRelatedRows`) rather than adding another way to reach related rows.

An included relation's `count()` (`include('posts', (p) => p.count())`) is the nearest existing concept. It projects a count for the application, so it goes through the target's aggregate lowering and takes its predicate by refining the include with `where`. A count order compares inside the database, so it uses the plain aggregate, and it takes its predicate as an argument because an order has no refinement chain to attach one to.

## Consequences

- The rows of the main query never multiply, so `limit`, `offset` and includes behave exactly as for a column order.
- Where a plan wraps the base table in a derived table that exposes only a projection (the `distinct()` wrap under `aggregate()` and `groupBy().aggregate()`, and the include dedup wraps), each expression order is projected inside the wrap as a hidden `__order_N` column and the outer order reads that column.
- Joining the counts adds no statement.
- If two rows have the same count and no further order decides between them, the subquery and the join can place them differently. With a `limit` that also decides which of them are returned. A query that needs a fixed order names a further column.
- An index that is in the database but not in the contract doesn't bring the subquery back, although the subquery would be faster with it. With such an index in the trial above, the same call took 26 ms with the counts joined, and 11 ms with the subquery. Adding the index to the contract restores the subquery.
- Inside an include, a relation order is built against the child's own table alias, as a child filter is, and the related table inside the subquery gets its own alias from the same scope.
- Keyset pagination over a relation order, a count, an extension-operation result such as a vector distance, or a `nulls` order is not supported; `cursor()` throws for each. Supporting it needs cursor values for computed expressions and null-aware comparisons.

## Alternatives considered

**LEFT JOIN the related table into the main query.** For a to-many relation the join multiplies rows, so a count needs `GROUP BY` over every selected column, and `limit`, `offset` and `DISTINCT` then apply to the grouped rows. A to-one join cannot multiply rows; there the case for the subquery is one lowering for both cardinalities and no alias management in the main query, at the cost of evaluating the subquery once per outer row. The joined counts have at most one row for each outer row, so they don't multiply rows and need no grouping of the main query.

**Always join the counts.** This would be one form for every contract. But with an index, the subquery does less work, and the ORM needs it anyway for the cases listed above.

**Ask the database which indexes it has.** The SQL would then depend on the state of the database, and a query could change without a change to the application ([ADR 164](ADR%20164%20-%20Repository%20Layer.md)).

**Skip non-column orders when building the keyset.** The keyset then ignores an ordered axis, so the next page starts at the wrong row. Rejected in favour of refusing the cursor.

**Sort in memory after fetching.** This breaks `limit` and `offset`, which must apply after ordering, and loads every row. Rejected.
