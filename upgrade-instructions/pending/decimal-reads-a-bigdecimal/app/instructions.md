---
changes:
  - id: psl-decimal-reads-a-bigdecimal
    summary: |
      On PostgreSQL, MySQL, MariaDB and MongoDB, a bare `Decimal` field now reads and writes a `BigDecimal` from `@formatjs/bigdecimal` where it read and wrote decimal text, such as `"12.50"`. The column, or the BSON type, and the stored values do not change. To keep reading text, write `Decimal(as: string)`, keeping the other arguments; to take the new value, pass and read `BigDecimal` values, imported from the target's package. A Prisma 7 PostgreSQL schema's `Decimal` and a Prisma 6 MongoDB schema's `Decimal` read a `BigDecimal` too. SQLite is not affected.
    detection:
      glob: "**/*.prisma"
      matches:
        - '\n[ \t]+[A-Za-z_]\w*[ \t]+(?:=[ \t]*)?Decimal(?![\w$])(?!\([^)]*(?<![\w$])as[ \t]*:)'
  - id: ts-decimal-reads-a-bigdecimal
    summary: |
      In a TypeScript contract on PostgreSQL, MySQL, MariaDB or MongoDB, `type.Decimal(...)` now reads and writes a `BigDecimal`. To keep reading decimal text, call `type.Decimal({ as: 'string', ... })` with the other options; to take the new value, pass and read `BigDecimal` values.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?<![\w$])type\.Decimal\((?![^)]*(?<![\w$])as[ \t]*:)'
  - id: contract-types-list-the-bigdecimal-aggregates
    summary: |
      The `contract.d.ts` that `prisma contract emit` writes for a PostgreSQL, MySQL or MariaDB contract now lists the aggregate results of the new `BigDecimal` codecs, whether or not the contract has a `Decimal` field. Re-emit each contract; `contract.json` and its hashes do not change unless a field is a bare `Decimal`.
    detection:
      glob: "**/contract.d.ts"
      matches:
        - "(?<![\\s\\S])(?![\\s\\S]*-bigdecimal@1')[\\s\\S]*readonly '(?:pg/numeric|mysql/decimal)@1'"
---

# A bare `Decimal` reads a `BigDecimal`

On PostgreSQL, MySQL, MariaDB and MongoDB, `Decimal` takes an `as` option, the value the application reads: `bigDecimal`, the default, or `string`. A bare `Decimal` is `as: bigDecimal`, so a field written `Decimal` now reads and writes a `BigDecimal` from [`@formatjs/bigdecimal`](https://www.npmjs.com/package/@formatjs/bigdecimal) 0.2.12, which holds every digit of the value. Until this release it read and wrote decimal text, such as `"12.50"`, which is what `Decimal(as: string)` reads now.

| Target | `Decimal` becomes | Codec | `Decimal(as: string)` becomes | Codec |
| --- | --- | --- | --- | --- |
| PostgreSQL | `NumericBigDecimal` | `pg/numeric-bigdecimal@1` | `NumericString` | `pg/numeric@1` |
| MySQL and MariaDB | `NumericBigDecimal(65, 30)` | `mysql/decimal-bigdecimal@1` | `NumericString(65, 30)` | `mysql/decimal@1` |
| MongoDB | `Decimal128BigDecimal` | `mongo/decimal128-bigdecimal@1` | `Decimal128` | `mongo/decimal128@1` |

The explicit types `NumericString` and `Decimal128`, and their codecs, do not change. SQLite's `Decimal` is `DecimalString`, decimal text, as before: a match in a project whose `prisma.config.ts` uses the SQLite target needs no change.

Each target's package exports the class, so the application uses the copy Prisma reads and writes:

| Target | Import `BigDecimal` from |
| --- | --- |
| PostgreSQL | `@prisma/orm-postgres/runtime` |
| MySQL | `@prisma/orm-mysql/runtime` |
| MariaDB | `@prisma/orm-mariadb/runtime` |
| MongoDB | `@prisma/orm-mongo/bson` |

## `psl-decimal-reads-a-bigdecimal`

Choose, field by field, between the two values.

**To keep reading decimal text**, add `as: string` to the field's type, keeping its other arguments and attributes, in Prisma 8 schemas whose config uses the PostgreSQL, MySQL, MariaDB or MongoDB target:

```prisma
model Product {
  id     Int                                          @id
  price  Decimal(as: string, precision: 10, scale: 2) // was Decimal(precision: 10, scale: 2)
  rate   Decimal(as: string)                          // was Decimal
  scores Decimal(as: string)[]                        // was Decimal[]
}
```

A type alias written with `Decimal`, such as `types { Money = Decimal(precision: 10, scale: 2) }`, takes `as: string` the same way. Re-emit the contract with `prisma contract emit`: it is the same contract as before, and the application code does not change.

**To read a `BigDecimal`**, keep the field as it is, run `prisma contract emit`, and change the code that reads and writes the field:

```ts
import { BigDecimal } from '@prisma/orm-postgres/runtime';

await invoices.create({ id: 1, total: new BigDecimal('12.5'), rebate: null, printed: '0' });
const greater = await invoices
  .select('id')
  .where((invoice) => invoice.total.gt(new BigDecimal('10')))
  .all();
```

Here `invoices` is a model's collection, such as `db.orm.public.Invoice`, whose `total` is a `Decimal` and `printed` a `Decimal(as: string)`.

- A write takes a `BigDecimal` only. A string, a `number` or a `bigint` is refused with `RUNTIME.ENCODE_FAILED`, and so is a `BigDecimal` made by another installed copy of `@formatjs/bigdecimal`: import the class from the table above, not from `@formatjs/bigdecimal` directly.
- Compare with the class's methods, such as `a.eq(b)` and `a.lessThan(b)`. The operators `<` and `>` compare the two values' text, not their numbers. `new BigDecimal('NaN').eq(new BigDecimal('NaN'))` is `false`.
- A `BigDecimal` keeps no trailing zeros: `new BigDecimal('1.50').toString()` is `"1.5"`, and so is the value `JSON.stringify` writes for it. A value read from a `decimal(10,2)` column that holds `1.50` prints `1.5`.
- `toNumber()` rounds to the nearest JavaScript `number`; avoid it where the digits matter.

The [scalar types reference](../../../../docs/reference/scalar-types.md#decimal-values) lists the limits of the class and of each database. On MongoDB a `BigDecimal` is written without its trailing zeros, so a value read and written back is stored as `1.5` where it held `1.50`; queries find it either way.

Either way, the column, or the BSON type of a MongoDB field, and the values stored do not change. The codec id in the contract does, for each field you keep as `Decimal`, so the contract's storage hash changes:

- With migrations: `prisma migration plan` writes a migration with no operations, then `prisma db migrate` applies it and moves the marker.
- With `prisma db update`: run it. It applies no operations and records the new contract on the database.

On PostgreSQL, a bare `Decimal` default with trailing zeros on a column without precision and scale, such as `Decimal @default(1.50)`, is now written to a new column as `DEFAULT 1.5`, and `prisma contract infer` prints a database default of `1.50` on such a column as `@default(1.5)`. A column that already has the default keeps it, and `db verify` accepts it. To have the default written as you wrote it, use `Decimal(as: string)`.

`prisma contract infer` writes a PostgreSQL `numeric` column, and a MySQL or MariaDB `decimal` column, as `Decimal`, which now reads a `BigDecimal`; add `as: string` to the fields that should read text. A Prisma 7 PostgreSQL schema read with `prisma7Schema(...)` reads `Decimal` and `@db.Decimal` as `NumericBigDecimal`. A Prisma 6 MongoDB schema read with `prisma6Schema(...)` reads `Decimal` as `Decimal128BigDecimal`. A Prisma 7 or Prisma 6 schema has no `as` option: to keep decimal text for such a field, write the schema in Prisma 8 PSL with `Decimal(as: string)`.

## `ts-decimal-reads-a-bigdecimal`

In a TypeScript contract, add `as: 'string'` to keep decimal text, keeping the other options:

```ts
field.column(type.Decimal({ as: 'string', precision: 10, scale: 2 })); // was type.Decimal({ precision: 10, scale: 2 })
field.scalar(type.Decimal({ as: 'string' })); // MongoDB, was type.Decimal()
```

Or keep the call and change the application code as above. `type.NumericString(...)` and, on MongoDB, `type.Decimal128()` keep reading decimal text; `type.NumericBigDecimal(...)` and `type.Decimal128BigDecimal()` are the new explicit types. A MongoDB contract that still calls the removed `field.decimal128()` is refused with a message that names `field.scalar(type.Decimal({ as: 'string' }))`, which gives the codec `field.decimal128()` gave.

## `contract-types-list-the-bigdecimal-aggregates`

Run `prisma contract emit` for each PostgreSQL, MySQL and MariaDB contract. The new `contract.d.ts` adds the aggregate results of `pg/numeric-bigdecimal@1` or `mysql/decimal-bigdecimal@1` to `AggregateTypes`: `sum`, `min` and `max` of a `BigDecimal` field read a `BigDecimal`, and on PostgreSQL so does `avg`, while `avgDecimal` keeps reading decimal text; MySQL and MariaDB have no `avg` over a `Decimal`. The `contract.d.ts` copies under `migrations/snapshots/` describe past contracts and stay as they are.
