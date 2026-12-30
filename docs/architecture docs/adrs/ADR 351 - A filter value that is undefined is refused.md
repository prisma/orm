---
type: ADR
title: "A filter value that is `undefined` is refused"
description: "In both ORM clients, `undefined` as a filter value is an error, at compile time where the types show it and always at run time. It means neither \"leave this out\", as in Prisma 7, nor \"is null\". Use `with` for an optional filter, and `null` for rows without a value. In written data, it leaves the field out, but a prepared parameter refuses it."
x-belongs-to: "/design/subjects/queries.md"
x-concerns:
  - "/design/subjects/declined-features.md"
  - "/design/subjects/extensions.md"
---

# ADR 351 — A filter value that is `undefined` is refused

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Queries](../../design/subjects/queries.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-12-21
**Related:** [ADR 259 — Query fragments are functions](ADR%20259%20-%20Query%20fragments%20are%20functions.md) (`with` and `optionalFilters`), [ADR 265 — A collection keeps its class through the chain](ADR%20265%20-%20A%20collection%20keeps%20its%20class%20through%20the%20chain.md) (`where(all())` and writes that need a condition), [ADR 272 — Packages contribute collection methods computed from a model](ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md) (contributed methods), [ADR 299 — Prisma 8 has no `Prisma.skip`](ADR%20299%20-%20Prisma%208%20has%20no%20Prisma.skip.md), [ADR 210 — Prepared Statements](ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md) and [ADR 318 — MongoDB prepared statements](ADR%20318%20-%20MongoDB%20prepared%20statements.md) (a parameter bound to `undefined`).

## At a glance

```ts
const { tenantId, status } = input; // status may be undefined

db.Article.where({ tenantId, status });            // compile error, and ORM.ARGUMENT_INVALID at run time
db.Article.where({ tenantId })
  .with((q) => status !== undefined && q.where({ status })); // an optional filter
db.Article.where({ authorId: authorId ?? null });  // null matches rows that have no value
```

## Decision

In both Prisma 8 ORM clients, a filter value that is `undefined` is refused. A filter never matches more rows than it names because a value was missing.

- **Where.** Every place that turns a caller's value into a condition refuses `undefined` before a statement is built. In both clients: object filters in `where`, comparisons, and a prepared statement's parameter. The MongoDB client also checks the keys of an embedded document and the items of a list used as a filter value; a `Json` value is not looked into. In the SQL client only: object filters in `first(object)` and `firstOrThrow(object)` (the MongoDB client's `first()` and `firstOrThrow()` take no argument), relation filters, nested `connect` and `disconnect` criteria, `whereUnique`, a cursor with any field `undefined`, a `where` callback that returns no condition, and operations a target or extension contributes whose expression binds `undefined`.
- **When.** At run time everywhere. At compile time wherever the types can see the value, with and without `exactOptionalPropertyTypes`: the fields of an object filter and comparison values. In the MongoDB client, the compile-time check covers the top-level fields of a `where` object only; the fields of an embedded document used as a filter value are typed `unknown`, so `users.where({ homeAddress: { city } })` with `city: string | undefined` compiles and is refused when it runs. An optional property (`{ status?: string }`) compiles, because TypeScript cannot tell a missing key from a present `undefined` there; the run-time check covers it.
- **The error.** `ORM.ARGUMENT_INVALID` with `problem: 'undefined-filter-value'` (or `'undefined-comparison-value'`, with `meta.operator`), naming the model and the field. A cursor field is refused with `ORM.CURSOR_VALUE_MISSING`, and a prepared parameter with `RUNTIME.PREPARE_MISSING_PARAM`. The fix names a required value first ("check it before the query"), then `with` for an optional filter, then `null`. A call that names one row (`first(object)`, `whereUnique`, `connect`, `disconnect`) does not suggest `with`, because there an optional filter returns or changes some other row. Most compile errors carry the same advice as a hint in the type the compiler prints; the errors that print without the hint are under Consequences.
- **`null` means "is null".**
- **An optional filter** is written in the application's code, with `with` ([ADR 259](ADR%20259%20-%20Query%20fragments%20are%20functions.md)). In the SQL client, `with(optionalFilters({ status, published }))` does this for several equality filters at once. The MongoDB client has no `optionalFilters`.

Writes in `create`, `update` and `upsert` data are not filters: an `undefined` field there is left out, which never widens what a statement touches. The exception is a prepared statement's parameter: one bound to `undefined` is refused wherever it is used, in written data and in query builder statements too, because the check is in the shared runtime ([ADR 210](ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md), [ADR 318](ADR%20318%20-%20MongoDB%20prepared%20statements.md)). A filter that has no condition at all, such as `where({})`, is not refused for a read; a write refuses it ([ADR 265](ADR%20265%20-%20A%20collection%20keeps%20its%20class%20through%20the%20chain.md)).

## Why

Applications pass request parameters and parsed input straight into filters: `where({ tenantId, status })` with values taken from a URL or a form. A value that is missing because of a typo, a renamed parameter or an optional field must never make a read return more rows, such as another tenant's, or make a write change more rows. That holds for code written for Prisma 8 as much as for code upgraded from Prisma 7.

In Prisma 7, `undefined` in a filter meant "leave this field out". `findFirst({ where: { email: undefined } })` returned the first user, and `deleteMany({ where: { id: undefined } })` emptied the table. Prisma 7 code is full of `where: { tenantId, status }` with an optional `status`, and an upgrade carries those calls over. Each one that keeps a silent meaning reads or changes rows nobody asked for. Refused, each one names the field and shows the fix.

`with` covers the optional filter, and `null` already says "no value", so an `undefined` that remains is most likely a mistake. When we cannot tell which condition was meant, we refuse. A refusal can be relaxed within 8.x; a new refusal cannot be added there, because code that compiled against 8.0 must keep compiling.

## Alternatives considered

- **`undefined` means "leave this out", with a check on the write.** Prisma 7's meaning plus a guard against an empty filter. `first({ email: undefined })` still returns an arbitrary user, and `where({ tenantId: undefined, status: 'draft' }).deleteAll()` still deletes every tenant's drafts, because the filter is not empty.
- **`undefined` means "is null".** What Active Record and MikroORM do. A Prisma 7 call that an upgrade misses then returns wrong rows with no error.
- **A value that marks a filter optional:** `Prisma.skip` ([ADR 299](ADR%20299%20-%20Prisma%208%20has%20no%20Prisma.skip.md)), or `where({ status: optional(status) })`. It hides which conditions may be missing, and needs rules of its own for a half-empty filter: with no `tag`, `some({ name: optional(tag) })` could mean "has any tag". `with` skips a whole condition, so the question does not come up.
- **A helper that strips `undefined` from an object, or returns one to spread.** It hides which filters are optional, or writes each field twice, and works only for equality.
- **Refusing `where({})` in `where`, for reads too.** A filter built from data can legitimately be empty before a read.

## Consequences

- An `undefined` that the types cannot see (an optional property, a variable typed as the filter type, a field of an embedded document in a MongoDB filter, plain JavaScript) fails only when the call runs. The upgrade instructions say how to find such calls.
- Some compile errors do not print the hint: `ilike` and the other operations a target or extension contributes, and, on TypeScript 5.9, a `where`, `first` or `firstOrThrow` callback when the contract is a `defineContract` value, where TypeScript cuts the long expected type off before the hint (TML-4242). Those calls are still refused at compile time and at run time.
- A package that contributes a collection method must not drop a condition because an argument is `undefined` ([ADR 272](ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)).
- The MongoDB query builder (`db.query`) still sends a comparison with `undefined` to the driver, which sends it as `null`. That is to be refused before MongoDB is generally available (TML-4241).

No revisit-if condition is recorded.
