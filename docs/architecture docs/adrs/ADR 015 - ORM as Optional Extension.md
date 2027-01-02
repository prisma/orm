---
type: ADR
title: "ORM as an optional extension over the SQL query builder"
description: "The ORM client is its own package above the SQL family, and no package of the family depends on it. It builds the same relational AST as the SQL query builder and writes no SQL. The builder has no models, relations or includes. Applications can use the builder or raw SQL alone, but the database packages always bundle the ORM."
x-belongs-to: "/design/subjects/queries.md"
x-concerns:
  - "/design/subjects/packages-and-layering.md"
---

# ADR 015 — ORM as an optional extension over the SQL query builder

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Queries](../../design/subjects/queries.md). <!-- recall -->

## At a glance

```text
application code
  |-- ORM client: models, relations, includes   (optional)
  |       builds the relational AST
  |-- SQL query builder: tables and columns
  |       builds the same relational AST
  v
adapter renders the AST to SQL for its database
```

The ORM client and the SQL query builder sit side by side on a SQL client. Both build the same relational AST, which the adapter renders to SQL. The SQL builder and everything below it work without the ORM.

## Decision

The ORM is a layer over the SQL family, not part of it:

- **Its own package.** The ORM client is `@internal/sql-orm-client`, registered in the extensions domain ([ADR 140](ADR%20140%20-%20Package%20Layering%20%26%20Target-Family%20Namespacing.md)). It depends on the SQL family's packages; none of them depends on it. Each SQL database package bundles it and exposes it as `db.orm`, beside the SQL query builder's `db.sql`.
- **The same AST.** The ORM builds each statement's relational AST with `@internal/sql-relational-core`, the same AST the SQL query builder builds, and the adapter renders it. The ORM writes no SQL and does no dialect-specific lowering of its own.
- **No ORM surface in the builder.** The SQL query builder has no models, relations or includes. Features that only the ORM needs stay in the ORM package.
- **Use is optional.** An application can query with the SQL builder or raw SQL alone, and can drop from the ORM to either for a case the ORM does not cover.

How the ORM runs a call, including that one call may run several statements, such as one query per relation, is recorded in [ADR 164](ADR%20164%20-%20Repository%20Layer.md).

## Why

ORM features that leak into the core query builder make it larger and harder to keep portable across databases. Keeping the ORM a separate layer has three results:

- The builder stays small.
- Both produce the same AST, so verification and middleware treat ORM and builder statements alike.
- A team can adopt only the layer it needs.

## Consequences

- An ORM feature that needs a new kind of AST node adds it to the shared relational AST, where the builder can use it too, rather than to the ORM alone.
- The ORM is bundled by the database packages, so an application installs it whether or not it uses `db.orm`.

## Alternatives considered

- **Build ORM features into the SQL query builder.** One surface to learn, but the builder grows with every ORM concern and loses its portability.
- **An ORM that writes its own SQL.** It would need its own dialect handling for every database, duplicating the adapters and bypassing what they guarantee.
- **A lane for an outside query builder, Kysely, beside our own.** Users write queries as they know them, and the lane translates Kysely's tree into our relational AST, so that middleware sees one kind of plan. Each construct needs a translation, or is refused, and the SQL side has several builders that do the same work. There is one SQL query builder instead. A plan also never carries another library's tree, because every middleware would then have to know that library.
