---
changes:
  - id: undefined-in-comparisons
    summary: |
      In the SQL ORM client, a comparison given `undefined` throws `ORM.ARGUMENT_INVALID` (`problem: 'undefined-comparison-value'`): on a field (`eq`, `gt`, `in` and the others), in `fns`, in `having`, an operation an extension registers such as `ilike`, and an `undefined` item of an `in` or `notIn` list. It used to compare with `NULL` or with nothing.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:eq|neq|ne|gt|gte|lt|lte|like|ilike|in|notIn)\s*(?:\?\.)?\('
        - '\.having\s*(?:\?\.)?\('
  - id: callback-returns-a-condition
    summary: |
      In the SQL ORM client, a callback given to `where`, `first`, `firstOrThrow`, `having`, a relation filter or a nested write's `where` must return a condition, and `and`, `or` and `not` take only conditions. Anything else, such as `undefined` from `(a) => status && a.status.eq(status)`, throws `ORM.ARGUMENT_INVALID` (`problem: 'not-a-condition'`); it used to add no condition.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:where|first|firstOrThrow|having|some|every|none|count)\s*(?:\?\.)?\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>'
        - '\b(?:and|or|not)\s*\('
  - id: undefined-in-contributed-methods
    summary: |
      A method called through `using` throws `ORM.ARGUMENT_INVALID` (`problem: 'undefined-argument'`) when an argument is passed as `undefined`, such as pgvector's `using.<field>_nearest(vector, maxDistance)` with `maxDistance` undefined and PostgreSQL's full-text `using.<index>(query)` with `query` undefined. Leaving an optional argument out still works.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.using\s*(?:\?\.|\.)'
  - id: undefined-prepared-parameter
    summary: |
      Running a SQL prepared statement with a declared parameter set to `undefined` throws `RUNTIME.PREPARE_MISSING_PARAM` (`meta.problem: 'undefined-param-value'`; the parameter's name moved from `details.name` to `meta.name`, also when it is missing), for statements from the ORM client and from the query builder alike. Such a parameter used to be sent as `NULL`, so a prepared insert or update with an optional value used to store `NULL`; pass `null` for that.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.prepare\s*(?:\?\.)?\('
---

## `undefined-in-comparisons`

The compiler already refuses a comparison value whose type includes `undefined`, so this change finds the values the types do not show: an optional property, a value typed `any`, and plain JavaScript. In each matched file, look at comparisons in SQL ORM callbacks whose value may be missing at run time, and decide what was meant:

- **The value is required.** Check it before the query and stop when it is missing.
- **The filter is optional.** Put the whole `where` inside `with`:

  ```ts
  // Before
  db.orm.public.Article.where((a) => a.createdAt.gte(input.since));

  // After
  const { since } = input;
  db.orm.public.Article.with((q) => since !== undefined && q.where((a) => a.createdAt.gte(since)));
  ```

- **Rows that have no value are meant.** Pass `null` to `eq` or `neq`.

In an `in` or `notIn` list, remove `undefined` items before the call. `having` has no `with` inside it: call `having` only when there is a value. `detection` also matches the query builders, which are unchanged, and the MongoDB ORM, which the `mongo-undefined-filters` instructions cover.

## `callback-returns-a-condition`

Find callbacks that can return something other than a condition, most often `value && row.field.eq(value)`, and a ternary whose other branch is `undefined`, `true` or `{}`. Move the test out of the callback:

```ts
// Before
db.orm.public.Article.where((a) => status && a.status.eq(status));

// After
db.orm.public.Article.with((q) => status !== undefined && q.where((a) => a.status.eq(status)));
```

For `first` and `firstOrThrow`, check the value before the query: without a condition they return any row. For an optional part of `and` or `or`, spread it in: `and(a.tenantId.eq(t), ...(status !== undefined ? [a.status.eq(status)] : []))`. In a nested write, call `where` only when there is a value.

## `undefined-in-contributed-methods`

Pass `maxDistance` to a `_nearest` method only when there is one:

```ts
// Before
q.using.embedding_nearest(vector, maxDistance);

// After, when maxDistance may be undefined
maxDistance === undefined
  ? q.using.embedding_nearest(vector)
  : q.using.embedding_nearest(vector, maxDistance);
```

The same holds for every method called through `using`: leave an optional argument out instead of passing `undefined`. For a full-text search whose query may be missing, check it before the call, or write `.with((q) => query !== undefined && q.using.<index>(query))`, which matches every row when there is no query.

## `undefined-prepared-parameter`

Find where a prepared statement runs (`ps.query(target, params)` and its other run methods) with a parameter that may be `undefined`.

- **A value to write**, in a prepared insert or update. It used to be sent as `NULL`. Pass `null` to keep storing no value:

  ```ts
  // Before
  await insertUser.execute(db.runtime(), { email, bio });

  // After
  await insertUser.execute(db.runtime(), { email, bio: bio ?? null });
  ```

- **A value in a filter.** Pass a value. `null` is a value, not "no filter": it never removes the condition. If the filter is optional, prepare a second statement without the parameter, and run it when there is no value.
