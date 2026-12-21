---
changes:
  - id: mongo-undefined-filter-value-is-refused
    summary: |
      The MongoDB ORM's `where` refuses a filter value that is `undefined`, with `ORM.ARGUMENT_INVALID`, where it used to leave the field out or, in a filter expression, send it as `null`. It refuses a key of an embedded document and an item of a list too, and `where({ field })` with a value that may be `undefined` no longer compiles. Write an optional filter as `.with((q) => value !== undefined && q.where({ field: value }))`; to match documents that have no value, pass `null`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.where\s*(?:\?\.)?\('
        - '\[[''"]where[''"]\]'
        - 'MongoFieldFilter\.'
        - 'Parameters<typeof [^>]*\.where>'
  - id: mongo-write-with-an-empty-filter-is-refused
    summary: |
      The MongoDB ORM's `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst`, `deleteFirst` and `upsert` throw `ORM.WHERE_MISSING` when the collection has no condition, such as after `where({})`, a filter object that came out empty, or `variant(...)` alone, which used to count. To change every document on purpose, write `where(all())`, with `all` from `@prisma/orm-mongo/orm`; it does not satisfy `updateFirst`, `deleteFirst` or `upsert`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst|upsert)\s*(?:\?\.)?\('
        - '\[[''"](?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst|upsert)[''"]\]'
        - 'requires a \.where\(\) filter'
  - id: mongo-prepared-parameter-undefined
    summary: |
      Running a MongoDB prepared statement with a declared parameter set to `undefined` throws `RUNTIME.PREPARE_MISSING_PARAM` with `meta.problem: 'undefined-param-value'`, where it was sent as `null`. The parameter's name moved from `details.name` to `meta.name`, also when it is missing.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - 'PREPARE_MISSING_PARAM'
        - '\.prepare\s*\('
---

## `mongo-undefined-filter-value-is-refused`

In every file matched by `detection`, look at the `where` calls of the MongoDB ORM (`db.orm.<root>`, from `@prisma/orm-mongo`). `detection` also matches the SQL ORM client and the query builders, which other instructions cover.

For each value in a `where` object, and each value in a filter expression such as `MongoFieldFilter.eq('status', status)`, decide what it means when it is `undefined`:

- **The value is required**, such as a tenant or an id. Check it before the query, and stop when it is missing. Do not use `with` for it: `.where({ tenantId }).with((q) => id !== undefined && q.where({ id })).deleteAll()` deletes everything the tenant has when `id` is missing.
- **The filter is optional**, such as a value from a query string. Move it into `with`: `.where({ tenantId, status })` becomes `.where({ tenantId }).with((q) => status !== undefined && q.where({ status }))`. `with` leaves the collection unchanged when its function returns `undefined`, `null`, `false` or `''`. Write `value !== undefined && …` for identifiers, numbers and booleans, which keeps `0`, `false` and `''` as values to filter by; `value && …` is right only for text and dates where a blank means no filter, and does not compile for a number or an optional boolean. A filter expression goes the same way: `.with((q) => since && q.where(MongoFieldFilter.gte('createdAt', since)))`.
- **Documents that have no value are meant.** Pass `null`, which matches a `null` or missing field: `where({ authorId: authorId ?? null })`.

The compiler reports a value that may be `undefined` in a `where` object with a message that starts "this value may be undefined". A value that may be `undefined` passed to `MongoFieldFilter`, such as `MongoFieldFilter.eq('status', status)`, is a compile error too. The compiler does not see an object typed with optional properties, a value inside an embedded document (its fields are typed `unknown`), a cast, a value wrapped in `MongoParamRef`, or plain JavaScript; those throw `ORM.ARGUMENT_INVALID` with `meta.problem: 'undefined-filter-value'` or `'undefined-comparison-value'` when the call runs, and `meta.field` names the path. Search for `where(` given a variable.

An `undefined` item of a list, such as `where({ tags: [tag, other] })` or `MongoFieldFilter.in('status', statuses)` with an `undefined` in `statuses`, is refused too: remove such items before the call, as in `statuses.filter((s) => s !== undefined)`.

A type written as `Parameters<typeof collection.where>[0]` now names `MongoFilterExpr` or a hint, because `where` checks an object against the argument it is given, so it does not name the object filter type. Name the filter type instead: `MongoWhereFilter<Contract, 'Model'>` from `@prisma/orm-mongo/orm` for the object form, or `MongoFilterExpr` from `@prisma/orm-mongo/query-ast/execution`, or pass the object to `where` directly.

`where` given `undefined`, `null`, a number, a string, an array or a promise is refused with `ORM.ARGUMENT_INVALID`. A number or a promise used to add no condition; `undefined` and `null` threw a `TypeError`, and a string or an array filtered on fields named `0`, `1`, …

## `mongo-write-with-an-empty-filter-is-refused`

For each write of the MongoDB ORM matched by `detection`, follow its collection back to the `where` calls that filter it. The write is now refused when none of them adds a condition:

- **`where({})`, or a filter object built at run time that can be empty.** Decide what an empty filter should do. If it should change nothing, stop before the write. If it should change every document, write `where(all())` in place of the empty filter, with `import { all } from '@prisma/orm-mongo/orm'`. This works for `updateAll`, `updateAndCount`, `deleteAll` and `deleteAndCount` only. `updateFirst`, `deleteFirst` and `upsert` need a condition that names the document: the MongoDB ORM takes no `orderBy` before `updateFirst` or `deleteFirst`, so `where(all())` would change any document, and `upsert` finds its document by the filter. Give them one, or the code was relying on whichever document came first.
- **`variant(...)` with no `where`**, such as `db.orm.tasks.variant('bug').deleteAll()`. A variant names a kind of document and is not a filter. To change every document of the variant, write `.variant('bug').where(all()).deleteAll()`. `.variant('bug').upsert(...)` needs a `where` that names the document.

Do not add `where(all())` only to make the error go away: check first that the code is meant to change every document. `where({ tenantId }).where({})` still runs, because the first `where` adds a condition.

Code that matched the old message, `<method>() requires a .where() filter`, matches `error.code === 'ORM.WHERE_MISSING'` instead. The message is now `Cannot <method> <Model>: its filter has no condition`, or `Cannot <method> <Model>: where(all()) names no document` for `updateFirst`, `deleteFirst` and `upsert` after `where(all())`, and `meta` is `{ model, method }`.

## `mongo-prepared-parameter-undefined`

Where a MongoDB prepared statement runs with a parameter that may be `undefined`, decide what it means. For a value to write, pass `null` to store no value. In a filter, `null` is a value, not "no filter": it matches a `null` or missing field. If the filter is optional, prepare a second statement without the parameter, and run it when there is no value. Code that reads `error.details.name` from `RUNTIME.PREPARE_MISSING_PARAM` reads `error.meta.name`.
