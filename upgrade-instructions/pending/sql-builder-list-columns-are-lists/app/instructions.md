---
changes:
  - id: sql-builder-list-column-in-a-one-value-position
    summary: |
      In the PostgreSQL SQL builder (`db.sql`), a list column (a `String[]` or other scalar list field) is now typed as a list, so it is refused where one value goes. `fns.eq` and `fns.ne` still compare a list column with an array or another list of the same element type. These no longer compile: an ordered comparison of a list column, such as `fns.gt(f.tags, ['b'])`, and a list column as the left operand of `fns.in` / `fns.notIn`, such as `fns.in(f.tags, [['a'], ['b']])`. Write an ordered comparison of lists in raw SQL (`db.raw.sql`), and a membership test of a whole list as `fns.or(fns.eq(f.tags, ['a']), fns.eq(f.tags, ['b']))`.
---
