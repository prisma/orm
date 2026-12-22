# @internal/extension-citext

PostgreSQL `citext` extension pack for Prisma 8. Published as the `/citext` entrypoints of `@prisma/orm-postgres-contrib`.

## Overview

`citext` is a contrib module that ships with PostgreSQL. It adds a text type that compares, orders and matches without regard to case, so `WHERE email = 'A@x.com'` finds `a@x.com`. The value keeps the case it was written in.

## Responsibilities

- **Data type**: `citext/citext`, written and reported as `citext`. Its stored form is the text; it casts from `pg/text` unchanged.
- **Codec**: `pg/citext@1`, a `string` at runtime, with the traits of a text codec (equality, order, text matching). It refuses enums: a `CHECK` on a citext column admits a member in another case.
- **PSL**: the type constructor `citext.Citext`, which `contract infer` prints for a `citext` column.
- **TypeScript**: the `citext()` column type from `/column-types`.
- **Extension**: the package declares no PostgreSQL extension. Your contract declares `citext`, and the planner creates it before any table that uses it; `db sign` and `db verify` check it is where the contract says. A Prisma 7 schema that lists `extensions = [citext]` reads as that declaration.

## Configuration

```typescript
import { definePrismaConfig } from 'prisma/config';
import citext from '@prisma/orm-postgres-contrib/citext/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [citext],
  }),
});
```

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension citext {}

model User {
  id    Int           @id
  email citext.Citext @unique
}
```

Choose where the extension goes:

- `extension citext {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension citext {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase for the `postgres` role. Otherwise a migration that creates a column of its type fails with `type "citext" does not exist`; declare the extension at the top level instead.
- `namespace unbound { extension citext {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.

In a TypeScript contract, list the declaration in `entities`:

```typescript
import { extension, unbound } from '@prisma/orm-postgres/contract-builder';

// entities: [extension('citext')]                              schema public
// entities: [extension('citext', { namespace: 'extensions' })] schema extensions
// entities: [extension('citext', { namespace: unbound })]      wherever the search path finds it
```

At runtime, pass `@prisma/orm-postgres-contrib/citext/runtime` in `extensions`.
