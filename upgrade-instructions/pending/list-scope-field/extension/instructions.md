---
changes:
  - id: list-scope-field-element-nullable
    summary: |
      An expression type written by hand with `many: true` and no `elementNullable` now reads as a list whose elements may be `null`: a query's result gives `(T | null)[]` where it gave `T[]`. Add `elementNullable: false` when the elements are never `null`, or write the type as `ListScopeField` from `@prisma/orm-family-sql/relational-core`, which requires it. Types the library builds already carry `elementNullable`. The detection matches `many: true` in a type, so it also matches types that already set `elementNullable`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - 'many\s*:\s*true'
---

# A list expression's type says whether its elements may be `null`

## `list-scope-field-element-nullable`

Every expression in the SQL query builder has a type that describes its value: its codec, whether it may be `null` and, for a list, whether the list's elements may be `null` (`elementNullable`). A type written by hand with `many: true` and no `elementNullable` used to give `T[]` in a query's result. It now gives `(T | null)[]`, the same as `ScalarListExpression` without its third argument. A type that sets `elementNullable` is unchanged.

```ts
// Before: results gave string[]
type Tags = Expression<{ codecId: 'pg/text@1'; nullable: false; many: true }>;

// After: say the elements are never null
type Tags = Expression<{ codecId: 'pg/text@1'; nullable: false; many: true; elementNullable: false }>;
// or
type Tags = Expression<ListScopeField<'pg/text@1', false, false>>;
```

When the elements may be `null`, set `elementNullable: true`, or leave the type as it is and read the result as `(T | null)[]`.
