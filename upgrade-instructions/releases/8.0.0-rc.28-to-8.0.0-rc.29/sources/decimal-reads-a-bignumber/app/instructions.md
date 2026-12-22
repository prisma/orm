---
changes:
  - id: psl-decimal-reads-a-bignumber
    summary: |
      On PostgreSQL, MySQL, MariaDB and MongoDB, a `Decimal` field written without `as` now reads and writes a `BigNumber` from `bignumber.js` where it read and wrote decimal text, such as `"12.50"`. The column, or the BSON type, and the stored values do not change. To keep reading text, write `Decimal(as: string)`, keeping the other arguments; to take the new value, pass and read `BigNumber` values, imported from the target's package. A Prisma 7 PostgreSQL schema read with `prisma7Schema` and a Prisma 6 MongoDB schema read with `prisma6Schema` read their `Decimal` fields as a `BigNumber` too. SQLite is not affected.
    detection:
      glob: "**/*.prisma"
      matches:
        - '(?:\n[ \t]*|\{[ \t]*)[A-Za-z_]\w*[ \t]+(?:=[ \t]*)?Decimal(?![\w$])(?![ \t]*\{)(?!\([^)]*(?<![\w$])as[ \t]*:)'
  - id: ts-decimal-reads-a-bignumber
    summary: |
      In a TypeScript contract on PostgreSQL, MySQL, MariaDB or MongoDB, `type.Decimal(...)` now reads and writes a `BigNumber`. To keep reading decimal text, call `type.Decimal({ as: 'string', ... })` with the other options; to take the new value, pass and read `BigNumber` values.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?<![\w$])type\.Decimal\((?![^)]*(?<![\w$])as[ \t]*:)'
  - id: contract-types-list-the-bignumber-aggregates
    summary: |
      The `contract.d.ts` that `prisma contract emit` writes for a PostgreSQL, MySQL or MariaDB contract now lists the aggregate results of the new `BigNumber` codecs, whether or not the contract has a `Decimal` field. Re-emit each contract; `contract.json` and its hashes do not change unless a field is a `Decimal` without `as`.
    detection:
      glob: "**/contract.d.ts"
      matches:
        - "(?<![\\s\\S])(?![\\s\\S]*-bignumber@1')[\\s\\S]*readonly '(?:pg/numeric|mysql/decimal)@1'"
---

# A `Decimal` field reads a `BigNumber`

On PostgreSQL, MySQL, MariaDB and MongoDB, a field written `Decimal` now reads and writes a `BigNumber` from [`bignumber.js`](https://www.npmjs.com/package/bignumber.js) 11.1.5, an object that holds every digit of the value and has methods for arithmetic and comparison. Until this release it read and wrote decimal text, such as `"12.50"`. `Decimal` now takes an `as` option, the value the application reads: `bigNumber`, the default, or `string`, which reads decimal text as before. Every `Decimal` written without `as` changes, whatever its other arguments: `Decimal`, `Decimal?`, `Decimal[]` and `Decimal(precision: 10, scale: 2)` alike.

Each choice is its own explicit type, the type the contract stores. Each explicit type has its own codec, which converts the value between the application and the database:

| Target | A bare `Decimal` becomes | Codec | `Decimal(as: string)` becomes | Codec |
| --- | --- | --- | --- | --- |
| PostgreSQL | `NumericBigNumber` | `pg/numeric-bignumber@1` | `NumericString` | `pg/numeric@1` |
| MySQL and MariaDB | `NumericBigNumber(65, 30)` | `mysql/decimal-bignumber@1` | `NumericString(65, 30)` | `mysql/decimal@1` |
| MongoDB | `Decimal128BigNumber` | `mongo/decimal128-bignumber@1` | `Decimal128` | `mongo/decimal128@1` |

On MySQL and MariaDB, written precision and scale are kept: `Decimal(precision: 10, scale: 2)` becomes `NumericBigNumber(10, 2)`. The explicit types `NumericString` and `Decimal128`, and their codecs, do not change. The column, or the BSON type of a MongoDB field, and the values already stored do not change either. SQLite's `Decimal` is `DecimalString`, decimal text, as before, and has no `as` option: the upgrade tool also flags SQLite schemas and contracts, which need no change.

## `psl-decimal-reads-a-bignumber`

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

A type alias written with `Decimal`, such as `types { Money = Decimal(precision: 10, scale: 2) }`, takes `as: string` the same way. Run `prisma contract emit`: the `contract.json` is the same as before, so the database needs no migration, and the application code does not change.

**To read a `BigNumber`**, keep the field as it is and run `prisma contract emit`. Then:

1. **Import `BigNumber` from the target's package.** A codec writes only instances of the `BigNumber` class the target's package exports, so import it from there, not from `bignumber.js`, even if the application depends on it:

   | Target | Import `BigNumber` from |
   | --- | --- |
   | PostgreSQL | `@prisma/orm-postgres/runtime` |
   | MySQL | `@prisma/orm-mysql/runtime` |
   | MariaDB | `@prisma/orm-mariadb/runtime` |
   | MongoDB | `@prisma/orm-mongo/bson` |

2. **Change the code that reads and writes the field.** Run your type check after `prisma contract emit`: code that passes a string, a `number` or a `bigint` for the field no longer compiles, and neither does most code that uses a value read from it as a string. For example, on PostgreSQL, with this model:

   ```prisma
   model Invoice {
     id      Int                 @id
     total   Decimal
     rebate  Decimal?
     printed Decimal(as: string)
   }
   ```

   and with `invoices` standing for the model's ORM collection, `db.orm.public.Invoice` on the client `db`:

   ```ts
   import { BigNumber } from '@prisma/orm-postgres/runtime';

   await invoices.create({ id: 1, total: new BigNumber('12.5'), rebate: null, printed: '0' });
   const greater = await invoices
     .select('id')
     .where((invoice) => invoice.total.gt(new BigNumber('10')))
     .all();
   ```

   - A write, a filter value and an update operand take a `BigNumber` only, MongoDB's `inc` and `mul` included: in an update callback `(u) => [u.amount.inc(new BigNumber('0.5'))]` on a `Decimal` field `amount`. A string, a `number` or a `bigint` is refused with `RUNTIME.ENCODE_FAILED`.
   - A value read from the field is a `BigNumber`. On PostgreSQL, MySQL and MariaDB so are the `sum`, `min` and `max` of the field, and its `avg` on PostgreSQL; `avgDecimal`, PostgreSQL's exact mean, still reads decimal text. On MongoDB a query-builder `group` accumulator over a `Decimal` field, such as `acc.sum`, returns the driver's `Decimal128` at run time, whichever `as` the field has, although `acc.sum`, `acc.min` and `acc.max` are typed as the field's value.
   - `invoice.total.gt(...)` above is the query builder's filter method. To compare two `BigNumber`s in your own code, use the class's methods `a.eq(b)`, `a.lt(b)`, `a.gt(b)`, `a.lte(b)`, `a.gte(b)` and `a.comparedTo(b)`, which returns `-1`, `0` or `1`. The operators `<` and `>` compare the two values' text, not their numbers, and `===` compares whether they are the same object. `new BigNumber(NaN).eq(NaN)` is `false`; test for it with `isNaN()`.
   - Compute with `plus`, `minus`, `times` and `div`. `plus`, `minus` and `times` are exact. `div` rounds the quotient to 20 digits after the point by default: `new BigNumber(1).div(3)` is `0.33333333333333333333`. `BigNumber.config({ DECIMAL_PLACES: 40 })` changes that number for every value of the class the target's package exports, including the values Prisma reads, so set it once, where the application starts, if you need it.
   - Round with `dp(n)`, which returns a `BigNumber`, or `toFixed(n)`, which returns text with `n` digits after the point; both round half away from zero by default, and take a rounding mode as a second argument.
   - Make a `BigNumber` from text, `new BigNumber('0.1')`: from a `number` it takes the value of that `number`, so `new BigNumber(0.1 + 0.2)` is `0.30000000000000004`.
   - Print a `BigNumber` with `toFixed()`, which prints every digit without an exponent. `toString()` uses exponent notation for a value of `1e21` or more, or below `1e-6`, in size: `new BigNumber('1e21').toString()` is `"1e+21"`. `JSON.stringify` writes `toJSON()`, which is the text `toString()` gives except that a negative zero is `"-0"`, so an API that returns a `BigNumber` in JSON can return exponent notation; convert it with `toFixed()` first where the text must not have an exponent.
   - A `BigNumber` keeps no trailing zeros: `new BigNumber('1.50').toFixed()` is `"1.5"`, so an API that returned `"12.50"` now returns `"12.5"`; `toFixed(2)` prints `"1.50"`. A value read from a `decimal(10,2)` column that holds `1.50` prints `1.5`. On MongoDB a value written, or read and written back, is stored as `1.5` where it held `1.50`; queries find it either way.
   - `toNumber()` rounds to the nearest JavaScript `number`; avoid it where the digits matter. The [scalar types reference](https://github.com/prisma/orm/blob/main/docs/reference/scalar-types.md#decimal-values) lists what the class and each database do with a value.

3. **Record the new contract on the database.** The codec id of each such field changes, so the contract's storage hash changes, while the column and the values do not:

   - With migrations: `prisma migration plan` writes a migration with no operations, then `prisma db migrate` applies it and records the new contract on the database.
   - With `prisma db update`: run it. It applies no operations and records the new contract on the database.

4. **Check defaults on PostgreSQL.** Look for a `Decimal` field with a default that ends in zeros after the point, such as `@default(1.50)`. Such a default is now written to a new column without them, as `'1.5'` cast to the column's type: a column with a scale, such as `numeric(10,2)`, still stores `1.50`, and a column without one stores `1.5`. `prisma contract infer` prints a database default of `1.50` as `@default(1.5)`. A column that already has the default keeps it, and `db verify` accepts it. If raw SQL or another client must see the default as you wrote it, write the field `Decimal(as: string)`.


Schemas that a tool reads or writes for you also read a `BigNumber`, whichever choice you make above:

- `prisma contract infer` writes a PostgreSQL `numeric` column as `Decimal`. Add `as: string` to the fields that should read text. MySQL and MariaDB have no `contract infer`.
- A Prisma 7 PostgreSQL schema read with `prisma7Schema(...)` in `prisma.config.ts` reads `Decimal` and `@db.Decimal` as `NumericBigNumber`.
- A Prisma 6 MongoDB schema read with `prisma6Schema(...)` reads `Decimal` as `Decimal128BigNumber`.

A Prisma 7 or Prisma 6 schema has no `as` option. To read decimal text for one of its fields, write the schema as Prisma 8 PSL, where the field is `Decimal(as: string)`; on PostgreSQL, `prisma contract print` writes the current contract as a Prisma 8 schema to start from.


## `ts-decimal-reads-a-bignumber`

In a TypeScript contract on PostgreSQL, MySQL, MariaDB or MongoDB, add `as: 'string'` to keep decimal text, keeping the other options. Leave a SQLite contract's `type.Decimal()` as it is: it has no `as` option. The upgrade tool finds calls written `type.Decimal(`. It does not find them in a contract that renames `type`, when it destructures the callback's argument (`({ type: t, field }) => …`) or imports the standalone `type` from the contract builder (`import { type as t }`); search such a contract for `.Decimal(` by hand.

```ts
field.column(type.Decimal({ as: 'string', precision: 10, scale: 2 })); // was type.Decimal({ precision: 10, scale: 2 })
field.scalar(type.Decimal({ as: 'string' })); // MongoDB, was type.Decimal()
```

Or keep the call and change the application code as the previous section says. `type.NumericString(...)` and, on MongoDB, `type.Decimal128()` keep reading decimal text; `type.NumericBigNumber(...)` and `type.Decimal128BigNumber()` are the new explicit types. The removed MongoDB helper `field.decimal128()` is still refused, and its message now names `field.scalar(type.Decimal({ as: 'string' }))`, which gives `mongo/decimal128@1`, the codec `field.decimal128()` gave.

## `contract-types-list-the-bignumber-aggregates`

Run `prisma contract emit` for each PostgreSQL, MySQL and MariaDB contract. The new `contract.d.ts` adds the aggregate results of `pg/numeric-bignumber@1` or `mysql/decimal-bignumber@1` to `AggregateTypes`: `sum`, `min` and `max` of a `BigNumber` field read a `BigNumber`, and on PostgreSQL so does `avg`, while `avgDecimal` keeps reading decimal text; MySQL and MariaDB have no `avg` over a `Decimal`. The `contract.d.ts` copies under `migrations/snapshots/` describe past contracts and stay as they are.
