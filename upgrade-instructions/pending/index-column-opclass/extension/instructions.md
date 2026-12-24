---
changes:
  - id: index-column-opclass
    summary: |
      A column of a contract index can state an operator class: `{ name: 'tags', opclass: 'jsonb_path_ops' }`, alone or beside `direction` and `nulls`. Code that treats every object column as an ordered one, or that rebuilds a column from `name`, `direction` and `nulls`, now misreads or drops the class.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bIndexColumn\b'
        - '\.nulls\b'
        - '\bindexColumnName\s*\('
---

## `index-column-opclass`

This applies to code that reads or copies the `columns` of an index in a SQL contract, such as a target, a printer or a planner. `IndexColumn` from `@prisma/orm-family-sql/contract/index-naming` has one more form. Only a contract read from a Prisma 7 schema with `ops:` holds it today, and only on PostgreSQL.

- **A test for an ordered column.** `typeof column !== 'string'` no longer means the column has an order. Test `column.direction !== undefined || column.nulls !== undefined`.
- **Code that builds a column again.** Copy the whole object (`{ ...column, name }`), or build it with `indexColumnWith(name, { direction, nulls, opclass })` from the same path, which gives the bare name when nothing is stated.
- **A target other than PostgreSQL.** Refuse a column with an `opclass` where you refuse one with `nulls`, so that the class is not dropped without a word.
- **An assignment that narrows a column to its ordering**, such as `const { direction, nulls }: { direction: 'asc' | 'desc'; nulls?: 'first' | 'last' } = column`, stops compiling, because both can now be absent.

A target that reads operator classes from its database passes them to `SqlIndexIR` as `liveOpclasses`, one per column. A stated class is compared with them. Do not put them on `columns`: that changes the hash `contract infer` recognizes an index by.
