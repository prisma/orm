---
changes:
  - id: fragment-on-the-client
    summary: |
      The ORM client that `orm()` returns no longer has a `fragment` member: it holds only the contract's namespaces. `OrmClientRootMembers` is replaced by `FragmentMember`, and `fragmentMember<Contract>()` returns the member. The facade clients offer `fragment` themselves (`db.fragment`, `tx.fragment`, the static entry), and `SqliteOrm` and `MysqlOrm` are now only the namespace's models. A facade or client that offers `orm` adds `...fragmentMember<Contract>()` to its static members and to its transactions' members. The detection matches a file that names `OrmClientRootMembers`, `SqliteOrm` or `MysqlOrm`, calls `orm(`, or calls `fragment` on an ORM client or with field declarations.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<![\w$])(?:OrmClientRootMembers|SqliteOrm|MysqlOrm)(?![\w$])'
        - '(?<![\w$.])orm\('
        - '\.fragment\(\s*[^\s()]'
        - '(?<![\w$])orm\.fragment\('
  - id: aggregate-operation-names-after-8-0
    summary: |
      `orm()` refuses a contributed aggregate operation with `ORM.AGGREGATE_OPERATION_RESERVED` only when its name is one of the members a collection has in Prisma 8.0. An operation named like a member added later to the base collection class is installed, and its reducer takes the name on the collection. It never takes a name from a member that a user's own collection class declares. One new refusal: an operation named like a member every JavaScript object inherits, such as `valueOf` or `toString`, is now refused with the same error, where it used to be skipped without one. Rename such an operation.
---

# The ORM client holds only the contract's namespaces

## `fragment-on-the-client`

`fragment(fields, body)` moved from the ORM client to the facade client. It needs no database connection, so the facades put it with the static members: `postgres()`, the serverless client and each of its connections, `sqlite()`, the MySQL and MariaDB clients, each Supabase role-bound client and the Supabase root of the service role client, every transaction and nested transaction, and the static entries.

| Before | After |
| --- | --- |
| `OrmClientRootMembers<Contract>` (ORM client) | `FragmentMember<Contract>`, the `fragment` member a client and its transactions offer |
| `orm({ runtime, context }).fragment(fields, body)` | `fragmentMember<Contract>().fragment(fields, body)` |
| `SqliteOrm`, `MysqlOrm`: the namespace's models and `fragment` unless a model is named `fragment` | the namespace's models only |
| `db.orm.fragment(...)`, `tx.orm.fragment(...)` | `db.fragment(...)`, `tx.fragment(...)` |

Import `FragmentMember` and `fragmentMember` from the `orm-client` entry, such as `@prisma/orm-family-sql/orm-client` or `@prisma/orm-postgres/orm-client`.

A facade or client that offers `orm` offers `fragment` beside it:

- Add `FragmentMember<TContract>` to the interface of its static members and of the members its transactions share, and `...fragmentMember<TContract>()` to the objects it builds for them.
- Where a type picked `fragment` off the ORM client, such as a type for one namespace of the ORM client with `fragment` added, drop `fragment` from it.
- In a test or test double that calls `fragment` on the ORM client, call it on the facade client or on `fragmentMember<Contract>()`.

## `aggregate-operation-names-after-8-0`

An extension that contributes an aggregate operation keeps working when a later 8.x release adds a member to collections with the same name. `orm()` refuses an operation only when its name is one a collection has in Prisma 8.0, such as `where`, `with`, `fragment` or `using`. For a name that a member added later to the base collection class has, the reducer is installed and takes the name on the collection, and the new member is not reachable on that client's collections. A member that a user's own collection class declares, at any depth, always keeps its name, and the operation gets no reducer on that class's collections.

These names are newly refused. An operation named like a member every JavaScript object inherits (`valueOf`, `toString`, `toLocaleString`, `hasOwnProperty`, `isPrototypeOf`, `propertyIsEnumerable`, `__proto__` and the `__define…__`/`__lookup…__` names) used to be skipped without an error, so it never appeared on a collection. An operation named `_row` used to be installed, although a collection's row type is read through `_row`. `orm()` now refuses all of them with `ORM.AGGREGATE_OPERATION_RESERVED`. Rename the operation.
