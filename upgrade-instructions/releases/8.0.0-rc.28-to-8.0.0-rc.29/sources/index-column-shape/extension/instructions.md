---
changes:
  - id: index-column-shape
    summary: |
      An element of an index's `columns` is `string | { name, direction?, nulls? }` where it was `string`. This applies to `Index` and `IndexInput` from `@prisma/orm-family-sql/contract/types`, to `SqlIndexIR` from `@prisma/orm-family-sql/schema-ir/types`, and to the `columns` of an index in the definition tree of `@prisma/orm-family-sql/contract-ts/contract-builder`. Code that reads an index's columns as strings has to read each column's name with `indexColumnName` from `@prisma/orm-family-sql/schema-ir/naming`. A column object always carries `direction`, `nulls` or both.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\bindexes\b[\s\S]{0,400}?\.columns\b'
        - '\b(?:SqlIndexIR|IndexElements|IndexInput|SqlIndexElements)\b'
---

# An index column is a name or a name with an order

## `index-column-shape`

An index's `columns` is a list of `IndexColumn`:

```ts
type IndexColumn =
  | string
  | {
      readonly name: string;
      readonly direction?: 'asc' | 'desc';
      readonly nulls?: 'first' | 'last';
    };
```

A bare string is a column without an order, and contracts that have no ordered column are stored and hashed as before. An object column carries at least one of `direction` and `nulls`, and no other key.

Search extension code and tests, outside `node_modules` and build output, for code that reads `columns` of an `Index`, of a `SqlIndexIR`, or of an index in a contract definition tree, and of values typed `IndexInput`, `IndexElements` or `SqlIndexElements`.

- Where code treats each column as a string, read the name with `indexColumnName(column)`, imported from `@prisma/orm-family-sql/schema-ir/naming`. This covers `columns.join(...)`, `columns.includes(name)`, `columns.map((c) => ...)` whose callback takes a string, comparisons such as `index.columns[0] === 'id'`, and lookups of `table.columns[column]`.
- Where code builds an index, keep passing bare strings for columns without an order. Type the list as `readonly IndexColumn[]`, importing the type from `@prisma/orm-family-sql/schema-ir/naming`, where a function accepts both forms.
- Where code compares two column lists, two bare strings compare as before. Two object columns are equal when `name`, `direction` and `nulls` are equal, and an absent `direction` equals `'asc'`.
- A target that renders `CREATE INDEX` and does not support ordering yet has to refuse an object column and not print only its name; the SQL it would write has a different order from the contract's.
