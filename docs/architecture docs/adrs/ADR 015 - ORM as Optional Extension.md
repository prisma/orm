# ADR 015 — ORM as an optional extension over the SQL query builder

## At a glance

The same read, written two ways on one PostgreSQL client, against the contract of `examples/prisma-8-demo` (a `User` model with a `kind` field and `posts`, stored in the table `user`):

```ts
// The ORM client: models and relations
const users = await db.orm.public.User.where({ kind: 'admin' }).include('posts').all();

// The SQL query builder: tables and columns, no ORM involved
const rows = await db.query(
  db.sql.public.user.select('id', 'email').where((f, fns) => fns.eq(f.kind, 'admin')).build(),
);
```

Both build the same relational AST, which the adapter renders to SQL. The SQL builder and everything below it work without the ORM.

## Decision

The ORM is a layer over the SQL family, not part of it:

- **Its own package.** The ORM client is `@internal/sql-orm-client`, registered in the extensions domain ([ADR 140](ADR%20140%20-%20Package%20Layering%20%26%20Target-Family%20Namespacing.md)). It depends on the SQL family's packages; none of them depends on it. A database package such as `@prisma/orm-postgres` bundles it and exposes it as `db.orm`, beside `db.sql`.
- **The same AST.** The ORM builds each statement's relational AST with `@internal/sql-relational-core`, the same AST the SQL query builder builds, and the adapter renders it. The ORM writes no SQL and does no dialect-specific lowering of its own.
- **No ORM surface in the builder.** The SQL query builder has no models, relations or includes. Features that only the ORM needs stay in the ORM package.
- **Use is optional.** An application can query with the SQL builder or raw SQL alone, and can drop from the ORM to either for a case the ORM does not cover.

How the ORM runs a call, including that one call may run several statements, such as one query per relation, is recorded in [ADR 164](ADR%20164%20-%20Repository%20Layer.md).

## Why

ORM features that leak into the core query builder make it larger and harder to keep portable across databases. Keeping the ORM a separate layer means the builder stays small, every lane produces the same AST, so verification, guardrails and middleware treat ORM and builder statements alike, and a team can adopt only the layer it needs.

## Consequences

- A statement from the ORM goes through the same middleware, guardrails and contract signature check as one from the SQL builder.
- An ORM feature that needs a new kind of AST node adds it to the shared relational AST, where the builder can use it too, rather than to the ORM alone.
- The ORM is bundled by the database packages, so an application installs it whether or not it uses `db.orm`.

## Alternatives considered

- **Build ORM features into the SQL query builder.** One surface to learn, but the builder grows with every ORM concern and loses its portability.
- **An ORM that writes its own SQL.** It would need its own dialect handling for every database, duplicating the adapters and bypassing what they guarantee.
