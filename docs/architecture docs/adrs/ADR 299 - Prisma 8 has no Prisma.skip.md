---
type: ADR
title: "Prisma 8 has no `Prisma.skip`"
description: "No special value means \"leave this filter out\", because a reader couldn't see which conditions may be missing. Write an optional filter with `with`, as in `.with((q) => status !== undefined && q.where({ status }))`. For several equality filters, the SQL ORM also has `with(optionalFilters({ status, published }))`."
x-belongs-to: "/design/subjects/queries.md"
x-concerns:
  - "/design/subjects/declined-features.md"
---

# ADR 299 — Prisma 8 has no `Prisma.skip`

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Queries](../../design/subjects/queries.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-10-22

---

## Decision

Never. Prisma 8 has no `Prisma.skip`. An optional filter is written with the collection's `with` method, which leaves the collection unchanged when its function returns `undefined`, `null`, `false` or `''`:

```ts
const articles = await db.Article
  .where({ tenantId })
  .with((q) => status !== undefined && q.where({ status }))
  .all();
```

For equality filters, `optionalFilters` writes the same test once for several values: `.with(optionalFilters({ status, published }))` adds `where({ status })` when `status` is not `undefined`, and the same for `published` ([ADR 259](ADR%20259%20-%20Query%20fragments%20are%20functions.md)). Any other optional filter is written with `with` and its own test.

Both ORM clients have `with`. `optionalFilters` is in the SQL ORM client only; in the MongoDB client, write each optional filter as `.with((q) => value !== undefined && q.where({ field: value }))`.

## Context

The [GA plan](https://github.com/prisma/orm/blob/196fa9e57c53befd65b8f75724aaa660ec480de3/planning/plan.md#never) lists "`Prisma.skip`" under Never. Will Madden decided it in the planning discussion of 2026-09-28 and 2026-09-29. The GA plan's decisions record the reason: "Never. It only made sense for Prisma 7's object-style queries" ([Query features: decided](https://github.com/prisma/orm/blob/196fa9e57c53befd65b8f75724aaa660ec480de3/planning/decisions.md#query-features-decided)).

## Why the test belongs in the application's code

Prisma 8 has object filters too, so `where({ status })` with an optional `status` comes up in it as it did in Prisma 7. There, `Prisma.skip` said "leave this field out", and so did `undefined`, unless `strictUndefinedChecks` was on.

A value that means "leave this out" hides a decision inside the filter: whoever reads `where({ tenantId, status })` cannot see that one of the two conditions may not be there. It also needs rules of its own for what a half-empty filter means, such as a relation filter that loses its only field. A test in the application's own JavaScript around a whole `where` says what happens when there is no value, works for every method that can be chained, and needs no rules ([ADR 259](ADR%20259%20-%20Query%20fragments%20are%20functions.md)).

`optionalFilters` moves that test into the library for one case, equality filters, without the costs of a skip value. Its name at the call site says that the conditions inside it are optional, so the reader sees which filters may be missing, and the required ones stay in `where`, which still refuses `undefined`. Each value is a whole `where` on one field or nothing, so there is no half-empty filter to give rules to: a relation filter, a range or text search still goes in `with` with its own test. `undefined` keeps its meaning everywhere else, so it is never a value that means "leave this out".

## Consequences

- Both ORM clients refuse a filter value that is `undefined` when the call runs, and when the code compiles wherever the types can see the value; a field of an embedded document in a MongoDB filter is refused only when the call runs ([ADR 351](ADR%20351%20-%20A%20filter%20value%20that%20is%20undefined%20is%20refused.md)). Reading it as "leave this out" is how a Prisma 7 `deleteMany({ where: { id: undefined } })` emptied a table. The error names the field, and for a filter that may be optional, `with`.

No revisit-if condition is recorded.
