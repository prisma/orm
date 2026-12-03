---
changes:
  - id: sql-builder-list-column-in-a-one-value-position
    summary: In the PostgreSQL SQL builder a list column is typed as a list, so an ordered comparison of it, it on the left of `in` / `notIn`, or a raw expression declared as one value in its place no longer compiles.
---

In the PostgreSQL SQL builder (`db.sql`), a list column (a `String[]` or other scalar list field) is now typed as a list, so it is refused where one value goes. `fns.eq` and `fns.ne` still compare a list column with an array or another list of the same element type.

These no longer compile:

- An ordered comparison of a list column, such as `fns.gt(f.tags, ['b'])`. Write it in raw SQL (`db.raw.sql`).
- A list column as the left operand of `fns.in` / `fns.notIn`, such as `fns.in(f.tags, [['a'], ['b']])`. Write it as `fns.or(fns.eq(f.tags, ['a']), fns.eq(f.tags, ['b']))`.
- A raw SQL expression declared as one value where a list goes, such as ``tags: fns.raw`array_append(${f.tags}, 'x')`.returns('pg/text@1')`` in an `update` callback, or the same expression compared with a list column in `fns.eq`. Declare it as a list: `.returns({ codecId: 'pg/text@1', many: { elementNullable: false } })`.
