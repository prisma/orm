---
changes:
  - id: write-with-an-empty-filter-is-refused
    summary: |
      In the SQL ORM client, `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst` and `deleteFirst` throw `ORM.WHERE_MISSING` before anything is sent when the collection's filter has no condition, such as after `where({})`, a filter object built from data that came out empty, or `variant(...)` alone. They used to change every row. To change every row on purpose, write `where(all())`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst)\s*(?:\?\.)?\('
        - '\[[''"](?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst)[''"]\]'
  - id: nested-missing-where-code
    summary: |
      A nested `updateFirst` or `deleteFirst` on a to-many relation without a `where` that filters throws `ORM.WHERE_MISSING`, where it threw `ORM.ARGUMENT_INVALID` with `problem: 'missing-where'`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - 'missing-where'
  - id: relation-mutation-where-called
    summary: |
      The `updateAll` and `deleteAll` descriptors of a SQL ORM relation mutation (`RelationMutationUpdateAll`, `RelationMutationDeleteAll`) have a required property `whereCalled`, which is `true` when `where` was called on the mutator.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bRelationMutation(?:UpdateAll|DeleteAll)\b'
        - '\bkind:\s*[''"](?:updateAll|deleteAll)[''"]'
---

## `write-with-an-empty-filter-is-refused`

In every file matched by `detection` in an extension, its example projects or its test projects, look at the writes of the SQL ORM client. `detection` also matches the MongoDB ORM, which is unchanged, and the query builders, whose `update()` and `delete()` are not these methods.

For each write, follow its collection back to the `where` calls that filter it. The write is now refused when none of them adds a condition:

- **`where({})`, or a filter object built at run time that can be empty**, such as one assembled from a request's query string. Decide what an empty filter should do. If it should change nothing, stop before the write when the filter is empty. If it should change every row, write `where(all())`, with `all` from the ORM client, in place of the empty filter.
- **A `where` callback that returns `and(...conditions)` of a list that can be empty.** The same choice applies.
- **`variant(...)` with no `where`**, such as `db.orm.public.Task.variant('bug').deleteAll()`. A variant names a kind of row and is not a filter. To change every row of the variant, write `.variant('bug').where(all()).deleteAll()`.
- **A call that got past the compile error with a cast**, such as `(db.orm.public.Session as any).deleteAll()`. Write `where(all())` and remove the cast.

Do not add `where(all())` only to make the error go away: check first that the code is meant to change every row.

`where({ tenantId }).where({})` still runs, because the first `where` adds a condition.

**Nested writes.** In a relation callback of `create` or `updateFirst`, `posts.updateAll(data)` and `posts.deleteAll()` without a `where` still change every row related to the record. After a `where` with no conditions, such as `posts.where(filter).deleteAll()` with an empty `filter`, they are refused. Where every related row was meant, leave the `where` out: `Object.keys(filter).length > 0 ? posts.where(filter).deleteAll() : posts.deleteAll()`.

## `nested-missing-where-code`

Where code catches the error of a nested `updateFirst` or `deleteFirst` on a to-many relation that has no `where`, test `error.code === 'ORM.WHERE_MISSING'` in place of `error.code === 'ORM.ARGUMENT_INVALID'` with `error.meta.problem === 'missing-where'`. The error's `meta` is now `{ model, method, relation }`, where it was `{ kind, relation, problem }`.

## `relation-mutation-where-called`

Code that builds an `updateAll` or `deleteAll` descriptor itself, in place of calling the mutator a relation callback receives, adds `whereCalled`: `true` when the descriptor's state comes from a `where`, otherwise `false`. A descriptor with `whereCalled: true` whose state has no condition is refused, as `where({}).deleteAll()` is. Code that only reads descriptors is unchanged.
