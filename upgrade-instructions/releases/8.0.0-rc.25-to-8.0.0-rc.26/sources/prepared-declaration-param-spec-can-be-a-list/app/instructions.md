---
changes:
  - id: prepared-declaration-param-spec-can-be-a-list
    summary: |
      `ParamSpec`, the type of each parameter in a prepared declaration (`@prisma/orm-family-sql/runtime`, and the `family-runtime` entry of each SQL database package, such as `@prisma/orm-postgres/family-runtime`), gains `many?: { elementNullable: boolean }`, for a parameter that holds a list. Code that is generic over a declaration, such as a function that wraps `prepare`, `prepareQuery` or `delegatingRuntime`, implements `PrepareMember` or `DelegatingRuntime`, or maps each parameter of a declaration to a value type, may no longer type-check where it treats every parameter as one value. Treat a spec with `many` as a list of its codec's values, or pass the declaration type on unchanged. The `ParamSpec` of `@prisma/orm-framework/operations`, for operation signatures, is a different type and does not change: leave code that uses only that one as it is.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\b(?:PrepareMember|prepareQuery|DelegatingRuntime|delegatingRuntime|ParamSpec)\b'
---

# A prepared declaration's parameter can be a list

## `prepared-declaration-param-spec-can-be-a-list`

A prepared statement on PostgreSQL can now take a whole list as one parameter, declared as `{ codecId: 'pg/int8@1', many: { elementNullable: false } }`. So `ParamSpec`, the type of each parameter in a declaration, gains `many?: { readonly elementNullable: boolean }`. It is exported from `@prisma/orm-family-sql/runtime` and from the `family-runtime` entry of each SQL database package, such as `@prisma/orm-postgres/family-runtime`; `PrepareMember` and `prepareQuery` come from the `orm-client` entries. The `ParamSpec` of `@prisma/orm-framework/operations`, which types the arguments and result of an operation, is a different type and does not change. The guide's search finds both, so check which one a file imports before you change it.

Code that only calls `db.prepare` with its own declaration does not change. Code that is generic over a declaration may no longer type-check: a function that wraps `prepare`, `prepareQuery` or `delegatingRuntime`, a class that implements `PrepareMember` or `DelegatingRuntime`, or a type that maps each parameter of a declaration to the value it takes. Where such code treats every parameter as one value of its codec, give a spec with `many` a list of its codec's values (with `null` elements when `elementNullable` is `true`), or pass the declaration type on to `prepare` unchanged. The type check finds each place.
