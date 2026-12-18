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

namespace unbound {
  extension citext {}
}

model User {
  id    Int           @id
  email citext.Citext @unique
}
```

`namespace unbound` means "wherever the connection's search path finds it": the extension is created with no schema named, and verification accepts it in any schema on the search path except Prisma's own schema `prisma`. To pin it to a schema, declare it in that namespace, such as `namespace extensions { extension citext {} }`, and put that schema on the search path of every connection, because columns name the type `citext` with no schema. A top-level `extension citext {}` is not used here: a block named `citext` in the default namespace hides the package's `citext.Citext`.

At runtime, pass `@prisma/orm-postgres-contrib/citext/runtime` in `extensions`.
