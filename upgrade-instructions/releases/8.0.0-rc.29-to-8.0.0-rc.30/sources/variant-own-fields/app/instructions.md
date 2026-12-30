---
changes:
  - id: variant-keeps-select-and-include
    summary: |
      In the SQL ORM client, `variant(...)` after `select(...)` or `include(...)` keeps the selected fields and the included relations in the result type, as the rows already did. Code that reads a field the selection leaves out no longer compiles, and casts that worked around the old type can be removed.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.variant\s*\('
  - id: variant-update-applies-both-tables-defaults
    summary: |
      In the SQL ORM client, an update after `variant(...)` that sets a field of either table applies the update defaults of the variant's own table too, such as an `updatedAt` field in it. No code change is needed unless something relied on that field staying as it was.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.variant\s*\('
---

## `variant-keeps-select-and-include`

In every file matched by `detection`, find chains of the SQL ORM client where `select(...)` or `include(...)` comes before `variant(...)`, such as `db.orm.public.Task.select('id', 'title').variant('bug')` or `db.orm.public.Task.include('comments').variant('bug')`.

The result type used to be the variant's full row, without the included relations, although the query returned only the selected fields and did return the relations. It is now what the query returns: after `select`, the selected fields, with the discriminator (the field that says which variant a row is, such as `Task.type`) narrowed to the variant's value when it is selected; after `include`, the variant's row with the included relations.

- Where the code reads a field the `select` leaves out, the compiler now reports it. The value was `undefined` at run time. Add the field to the `select`, or stop reading it.
- Where the code cast the result to reach an included relation, such as `as unknown as Bug & { comments: Comment[] }`, remove the cast.

## `variant-update-applies-both-tables-defaults`

This applies only when a variant is stored in its own table and a field in that table has an update default. In the schema, that is a model with `@@base(...)` and its own `@@map(...)`, and a field such as `updatedAt temporal.UpdatedAt`. If no model is like that, there is nothing to do.

For example, `Feature` has `@@base(Task, "feature")` and `@@map("features")`, and both `Task` and `Feature` have a field with an update default. `db.orm.public.Task.variant('feature').where({ id }).updateAll({ title: 'Later' })` sets a field of `tasks`. It used to change only the timestamp in `tasks`. It now changes the one in `features` too, because the two rows are one feature. `updateAndCount` and `updateFirst` do the same.

In every file matched by `detection`, find `updateFirst`, `updateAll` and `updateAndCount` calls after `variant(...)` of such a variant. Then look for code that reads the timestamp in the variant's table, such as a sync job that selects `features` rows changed since its last run.

- Where that code should see these updates, change nothing. It now does. It still misses three kinds of change, which move only the timestamp in the base table, so read that one too if they matter: an update made without `variant(...)`, and, in an `updateFirst` that sets nothing else, `disconnect` with criteria or `deleteFirst` on a relation whose key is in the base table.
- Where it relied on the timestamp moving only when a field of the variant's own table changed, that no longer holds. Record that change in a field of its own, set by the calls that make it.
