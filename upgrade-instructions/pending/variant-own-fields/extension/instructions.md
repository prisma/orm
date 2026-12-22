---
changes:
  - id: distinct-and-group-columns-are-column-references
    summary: |
      In the SQL ORM client, `CollectionState.distinct` and `distinctOn`, and `GroupedCollection.groupByColumns`, hold column references (`ColumnRef`, with the table and the column) instead of column names. `ref.column` gives the old name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:distinct|distinctOn|groupByColumns)\b(?!\s*\()'
---

## `distinct-and-group-columns-are-column-references`

In every file matched by `detection`, find code that reads `distinct` or `distinctOn` from a collection's `state`, or `groupByColumns` from a `GroupedCollection`, or that builds a `CollectionState` with them. Calls of the methods `distinct(...)` and `distinctOn(...)` are unchanged; the pattern leaves them out.

Each entry is now a `ColumnRef` from `@prisma/orm-family-sql/relational-core/ast`, which names the table alias and the column, because after `variant(...)` a column can be on the variant's own table. Where the code used the entries as column names, read `ref.column`. Where it builds a state by hand, write `table.column(name)` for each entry, with the collection's root table or the variant's table.
