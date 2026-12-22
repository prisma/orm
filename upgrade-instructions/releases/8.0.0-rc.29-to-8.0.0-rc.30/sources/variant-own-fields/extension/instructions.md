---
changes:
  - id: distinct-and-group-columns-are-column-references
    summary: |
      In the SQL ORM client, `CollectionState.distinct` and `distinctOn`, `GroupedCollection.groupByColumns`, and the `column` of an `AggregateSelector` and of an `IncludeScalar`, hold column references (`ColumnRef`, with the table and the column) instead of column names. `ref.column` gives the old name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:distinct|distinctOn|groupByColumns)\b(?!\s*\()'
        - '\bAggregateSelector\b|\bIncludeScalar\b|kind:\s*[''"](?:aggregate|includeScalar)[''"]'
---

## `distinct-and-group-columns-are-column-references`

In every file matched by `detection`, find code that reads `distinct` or `distinctOn` from a collection's `state`, `groupByColumns` from a `GroupedCollection`, or `column` from an aggregate selector (`{ kind: 'aggregate', fn, column }`) or a scalar include reducer (`{ kind: 'includeScalar', fn, column, state }`), and code that builds any of them. Calls of the methods `distinct(...)` and `distinctOn(...)` are unchanged; the pattern leaves them out.

Each entry is now a `ColumnRef` from `@prisma/orm-family-sql/relational-core/ast`, which names the table alias and the column, because after `variant(...)` a column can be on the variant's own table. Where the code used the entries as column names, read `ref.column`. Where it builds a state or a selector by hand, write `table.column(name)`, or `ColumnRef.of(alias, name)` with the alias of the table in the collection's state, the root table's or the variant's.
