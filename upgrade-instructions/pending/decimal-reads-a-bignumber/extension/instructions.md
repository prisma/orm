---
changes:
  - id: contract-types-list-the-bignumber-aggregates
    summary: |
      The `contract.d.ts` that `prisma contract emit` writes for a PostgreSQL, MySQL or MariaDB contract now lists the aggregate results of the new `BigNumber` codecs, whether or not the contract has a `Decimal` field. Re-emit each contract the extension ships or tests with; `contract.json` and its hashes do not change unless a field is a `Decimal` without `as`.
    detection:
      glob: "**/contract.d.ts"
      matches:
        - "(?<![\\s\\S])(?![\\s\\S]*-bignumber@1')[\\s\\S]*readonly '(?:pg/numeric|mysql/decimal)@1'"
  - id: psl-decimal-reads-a-bignumber
    summary: |
      On PostgreSQL, MySQL, MariaDB and MongoDB, a `Decimal` field without `as` in a contract the extension defines now reads and writes a `BigNumber` from `bignumber.js` where it read and wrote decimal text. To keep reading text, write `Decimal(as: string)`, keeping the other arguments. SQLite is not affected.
    detection:
      glob: "**/*.prisma"
      matches:
        - '(?:\n[ \t]*|\{[ \t]*)[A-Za-z_]\w*[ \t]+(?:=[ \t]*)?Decimal(?![\w$])(?![ \t]*\{)(?!\([^)]*(?<![\w$])as[ \t]*:)'
  - id: ts-decimal-reads-a-bignumber
    summary: |
      In a TypeScript contract the extension defines on PostgreSQL, MySQL, MariaDB or MongoDB, `type.Decimal(...)` now reads and writes a `BigNumber`. To keep reading decimal text, call `type.Decimal({ as: 'string', ... })` with the other options.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?<![\w$])type\.Decimal\((?![^)]*(?<![\w$])as[ \t]*:)'
---

# A bare `Decimal` reads a `BigNumber`

On PostgreSQL, MySQL, MariaDB and MongoDB, `Decimal` takes an `as` option, the value the application reads: `bigNumber`, the default, or `string`. A `Decimal` without `as` now becomes `NumericBigNumber` on PostgreSQL (`pg/numeric-bignumber@1`), `NumericBigNumber(65, 30)` on MySQL and MariaDB (`mysql/decimal-bignumber@1`) and `Decimal128BigNumber` on MongoDB (`mongo/decimal128-bignumber@1`), whose values are `BigNumber`s from `bignumber.js` 11.1.5. `Decimal(as: string)` becomes the type a bare `Decimal` became before: `NumericString`, `NumericString(65, 30)` or `Decimal128`, with the codecs `pg/numeric@1`, `mysql/decimal@1` and `mongo/decimal128@1`, which do not change. `BigNumber` is exported by `@prisma/orm-postgres/runtime`, `@prisma/orm-mysql/runtime`, `@prisma/orm-mariadb/runtime` and `@prisma/orm-mongo/bson`; import it from there, since a codec writes only instances of that class.

Code that keeps a bare `Decimal` uses the class's methods: `eq`, `lt`, `gt`, `lte`, `gte` and `comparedTo` to compare, not `<` or `>`, which compare text; `plus`, `minus` and `times`, which are exact, and `div`, which rounds the quotient to 20 digits after the point by default (`BigNumber.config` on the class the target's package exports changes that for every value of that class); `dp(n)` and `toFixed(n)` to round. `toFixed()` prints every digit without an exponent, while `toString()`, and `JSON.stringify`, which writes `toJSON()`, the text `toString()` gives except that a negative zero is `"-0"`, use exponent notation for long values, such as `1e+21`. A `BigNumber` keeps no trailing zeros: `1.50` prints `1.5`.

## `contract-types-list-the-bignumber-aggregates`

Run `prisma contract emit` for each PostgreSQL, MySQL and MariaDB contract the extension ships or uses in its tests. The new `contract.d.ts` adds the aggregate results of `pg/numeric-bignumber@1` or `mysql/decimal-bignumber@1` to `AggregateTypes`. The `contract.d.ts` copies under `migrations/snapshots/` describe past contracts and stay as they are.

## `psl-decimal-reads-a-bignumber`

For each field written `Decimal` in a Prisma 8 schema on PostgreSQL, MySQL, MariaDB or MongoDB, either keep it and pass and read `BigNumber` values in the extension's code, or add `as: string` to keep decimal text, keeping its other arguments and attributes:

```prisma
model Price {
  id     Int                                          @id
  amount Decimal(as: string, precision: 10, scale: 2) // was Decimal(precision: 10, scale: 2)
}
```

Then run `prisma contract emit`. With `as: string` the contract is the same as before. Keeping `Decimal` changes the field's codec id, and so the contract's storage hash; the column and the stored values do not change, and `prisma migration plan` writes a migration with no operations. A SQLite schema's `Decimal` keeps its meaning.

## `ts-decimal-reads-a-bignumber`

In a TypeScript contract on PostgreSQL, MySQL, MariaDB or MongoDB, add `as: 'string'` to keep decimal text, keeping the other options, or keep the call and pass and read `BigNumber` values. A SQLite contract's `type.Decimal()` has no `as` option and stays as it is. The upgrade tool finds calls written `type.Decimal(`. It does not find them in a contract that renames `type`, when it destructures the callback's argument or imports the standalone `type`; search such a contract for `.Decimal(` by hand. The edit:

```ts
field.column(type.Decimal({ as: 'string', precision: 10, scale: 2 })); // was type.Decimal({ precision: 10, scale: 2 })
field.scalar(type.Decimal({ as: 'string' })); // MongoDB, was type.Decimal()
```
