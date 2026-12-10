---
changes:
  - id: contract-types-list-the-bigdecimal-aggregates
    summary: |
      The `contract.d.ts` that `prisma contract emit` writes for a PostgreSQL, MySQL or MariaDB contract now lists the aggregate results of the new `BigDecimal` codecs, whether or not the contract has a `Decimal` field. Re-emit each contract the extension ships or tests with; `contract.json` and its hashes do not change unless a field is a `Decimal` without `as`.
    detection:
      glob: "**/contract.d.ts"
      matches:
        - "(?<![\\s\\S])(?![\\s\\S]*-bigdecimal@1')[\\s\\S]*readonly '(?:pg/numeric|mysql/decimal)@1'"
  - id: psl-decimal-reads-a-bigdecimal
    summary: |
      On PostgreSQL, MySQL, MariaDB and MongoDB, a `Decimal` field without `as` in a contract the extension defines now reads and writes a `BigDecimal` from `@formatjs/bigdecimal` where it read and wrote decimal text. To keep reading text, write `Decimal(as: string)`, keeping the other arguments. SQLite is not affected.
    detection:
      glob: "**/*.prisma"
      matches:
        - '(?:\n[ \t]*|\{[ \t]*)[A-Za-z_]\w*[ \t]+(?:=[ \t]*)?Decimal(?![\w$])(?![ \t]*\{)(?!\([^)]*(?<![\w$])as[ \t]*:)'
  - id: ts-decimal-reads-a-bigdecimal
    summary: |
      In a TypeScript contract the extension defines on PostgreSQL, MySQL, MariaDB or MongoDB, `type.Decimal(...)` now reads and writes a `BigDecimal`. To keep reading decimal text, call `type.Decimal({ as: 'string', ... })` with the other options.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?<![\w$])type\.Decimal\((?![^)]*(?<![\w$])as[ \t]*:)'
---

# A bare `Decimal` reads a `BigDecimal`

On PostgreSQL, MySQL, MariaDB and MongoDB, `Decimal` takes an `as` option, the value the application reads: `bigDecimal`, the default, or `string`. A `Decimal` without `as` now becomes `NumericBigDecimal` on PostgreSQL (`pg/numeric-bigdecimal@1`), `NumericBigDecimal(65, 30)` on MySQL and MariaDB (`mysql/decimal-bigdecimal@1`) and `Decimal128BigDecimal` on MongoDB (`mongo/decimal128-bigdecimal@1`), whose values are `BigDecimal`s from `@formatjs/bigdecimal` 0.2.12. `Decimal(as: string)` becomes the type a bare `Decimal` became before: `NumericString`, `NumericString(65, 30)` or `Decimal128`, with the codecs `pg/numeric@1`, `mysql/decimal@1` and `mongo/decimal128@1`, which do not change. `BigDecimal` is exported by `@prisma/orm-postgres/runtime`, `@prisma/orm-mysql/runtime`, `@prisma/orm-mariadb/runtime` and `@prisma/orm-mongo/bson`; a codec refuses a `BigDecimal` made by another installed copy of `@formatjs/bigdecimal`.

## `contract-types-list-the-bigdecimal-aggregates`

Run `prisma contract emit` for each PostgreSQL, MySQL and MariaDB contract the extension ships or uses in its tests. The new `contract.d.ts` adds the aggregate results of `pg/numeric-bigdecimal@1` or `mysql/decimal-bigdecimal@1` to `AggregateTypes`. The `contract.d.ts` copies under `migrations/snapshots/` describe past contracts and stay as they are.

## `psl-decimal-reads-a-bigdecimal`

For each field written `Decimal` in a Prisma 8 schema on PostgreSQL, MySQL, MariaDB or MongoDB, either keep it and pass and read `BigDecimal` values in the extension's code, or add `as: string` to keep decimal text, keeping its other arguments and attributes:

```prisma
model Price {
  id     Int                                          @id
  amount Decimal(as: string, precision: 10, scale: 2) // was Decimal(precision: 10, scale: 2)
}
```

Then run `prisma contract emit`. With `as: string` the contract is the same as before. Keeping `Decimal` changes the field's codec id, and so the contract's storage hash; the column and the stored values do not change, and `prisma migration plan` writes a migration with no operations. A SQLite schema's `Decimal` keeps its meaning.

## `ts-decimal-reads-a-bigdecimal`

In a TypeScript contract on PostgreSQL, MySQL, MariaDB or MongoDB, add `as: 'string'` to keep decimal text, keeping the other options, or keep the call and pass and read `BigDecimal` values. A SQLite contract's `type.Decimal()` has no `as` option and stays as it is. The upgrade tool finds calls written `type.Decimal(`. It does not find them in a contract that renames `type`, when it destructures the callback's argument or imports the standalone `type`; search such a contract for `.Decimal(` by hand. The edit:

```ts
field.column(type.Decimal({ as: 'string', precision: 10, scale: 2 })); // was type.Decimal({ precision: 10, scale: 2 })
field.scalar(type.Decimal({ as: 'string' })); // MongoDB, was type.Decimal()
```
