---
changes:
  - id: fragment-on-the-client
    summary: |
      A fragment for any model is made with `db.fragment(fields, body)` instead of `db.orm.fragment(fields, body)`, and inside a transaction with `tx.fragment(...)` instead of `tx.orm.fragment(...)`. `db.orm` now holds only the contract's namespaces (PostgreSQL) or models (SQLite, MySQL, MariaDB), so a namespace or model may be named `fragment`. Code that builds its own ORM client with `orm()` from `@prisma/orm-postgres/orm-client` gets the member from `fragmentMember<Contract>()`. The per-model form `db.orm.public.Post.fragment(body)` is unchanged.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '\.fragment\(\s*[^\s()]'
        - '(?<![\w$])orm\.fragment\('
---

# A fragment for any model is made on the client

## `fragment-on-the-client`

`fragment(fields, body)` moved from the ORM client to the client itself. It needs no database connection, so it is on every client and transaction: `postgres()`, the serverless client from `postgresServerless()` and each connection it returns, `sqlite()`, the MySQL and MariaDB clients, each Supabase role-bound client, `tx` inside a transaction and a nested transaction, and the client the static entry returns (`postgresStatic`, `sqliteStatic`, `mysqlStatic`, `mariadbStatic`).

| Before | After |
| --- | --- |
| `db.orm.fragment(fields, body)` | `db.fragment(fields, body)` |
| `tx.orm.fragment(fields, body)` | `tx.fragment(fields, body)` |
| `const { orm } = db; orm.fragment(fields, body)` | `const { fragment } = db; fragment(fields, body)` |
| `orm({ runtime, context }).fragment(fields, body)` | `fragmentMember<Contract>().fragment(fields, body)`, with `fragmentMember` from `@prisma/orm-postgres/orm-client` (or the `orm-client` entry of the database's package) |

In each file the detection matches, find each call `X.fragment(fields, body)` whose first argument is field declarations, written in place as an object or held in a variable:

- If `X` is `db.orm` or `tx.orm`, or another expression that ends in `.orm`, remove `.orm`.
- If `X` is a variable holding `db.orm`, call `fragment` on the client the variable came from.
- If `X` is the client `orm()` returned, replace `X.fragment` with `fragmentMember<Contract>().fragment`, where `Contract` is the contract type `orm()` was given, and import `fragmentMember` from the `orm-client` entry the file imports `orm` from.

The detection also matches calls whose first argument is a variable, so a file may hold calls that need no change. Leave calls on a collection, such as `db.orm.public.Post.fragment((posts) => ...)` or `posts.fragment(summarise)`, unchanged: they take one argument, a function.

On SQLite, MySQL and MariaDB, a model named `fragment` was hidden: `db.orm.fragment` was the method. It is now the model's collection.
