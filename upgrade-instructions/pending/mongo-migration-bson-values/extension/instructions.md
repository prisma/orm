---
changes:
  - id: mongo-migration-bson-values
    summary: |
      A MongoDB operation stores the BSON values of its documents as MongoDB Extended JSON and says so in a new field, `valueFormat`. An extension that ships MongoDB migrations holding such a value needs an application on this release or a later one, and one that assembles operations itself passes them to `encodeBsonValues`.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '@prisma/orm-(?:mongo|target-mongo|family-mongo)/'
---

## `mongo-migration-bson-values`

This applies only to an extension that ships MongoDB migrations, or builds MongoDB migration operations. 8.0.1 (`8.0.1-ea.0` for the MongoDB packages) and the release candidates before it lost the BSON values (a date, an `ObjectId`, a regular expression, a `Long`, …) written in a MongoDB `migration.ts`. This release stores them in `ops.json` as MongoDB Extended JSON, with the field `"valueFormat": "extendedJson"` on the operation.

### Migrations you ship

Read the filters, updates, pipelines, checks, validators and partial indexes of each `migration.ts`.

- **Only strings, whole and decimal numbers other than `-0`, booleans, `null`, and operators such as `{ $regex: '^a' }`.** Nothing to do. The migration keeps its content and hash. (If a check in it reads with the typed query builder, see the point about that below.)
- **A date, an `ObjectId`, `Decimal128`, `Int32`, `Double`, `Binary`, `UUID`, `Timestamp`, a `BSONSymbol`, a `DBRef`, a `Buffer`, a `Code` without a scope, a `BigNumber`, or an instance of another class whose `toJSON` method gives something else than the object's own fields, such as `URL`.** 8.0.1 refused the migration with `does not match computed hash`, so no application has applied it. (For an instance of another class, check that first: if a database has applied the migration, the next point holds for it.) Run `node <migration folder>/migration.ts` with this release, and ship what it writes. If it stops with `MIGRATION.INVALID_OPERATION_ENTRY`, the message says what to write: `{ $ref: '…', $id: … }` for a `DBRef`, `new Decimal128(value.toFixed())` for a `BigNumber`.
- **Anything else, and none of the values above:** a regular expression, a `Long`, a `BSONRegExp`, a `Uint8Array`, a `Code` with a scope, `NaN`, `Infinity`, `-0`, a `MinKey`, a `MaxKey`, `undefined`, a function, an instance of another class, or Extended JSON written by hand such as `{ $oid: '…' }`. 8.0.1 applied the migration with another value: `{}` for a regular expression, an object `{ "low": …, "high": … }` for a `Long`, no key at all for `undefined`, a subdocument for `{ $oid: '…' }`. Applications may have applied it, so do not change it or run its `migration.ts` again. Correct its effect in a new migration.
- **A check written by hand that compares with `null`, or orders values with `$gt`, `$gte`, `$lt` or `$lte`, uses `$in` with a regular expression, or compares with a document or an array.** Checks now compare as MongoDB does, also in a migration you have shipped: a missing field equals `null`, values of different types have no order, a document does not equal an array (8.0.1 took `{}` in the database for `[]` in the check, for example), and a comparison Prisma cannot make as MongoDB would stops `db migrate` with `MIGRATION.OPERATION_UNSUPPORTED`. 8.0.1 still answers the old way, and refuses nothing. The guide for applications lists the cases, under *Code that now stops*. If you ship a new migration with such a check, raise the peer dependency as the next point says. Do not change one that applications may have applied: tell them what can differ.
- **Any migration with the field `valueFormat`.** 8.0.1 refuses it. In the extension's `package.json`, raise the peer dependency on `@prisma/orm-mongo` (or on `@prisma/orm-target-mongo`) to the release you are upgrading to.
- **A shipped migration whose data transform reads, in its `check`, with the typed query builder, and holds only values JSON holds.** It works as before. Do not run its `migration.ts` again: that writes a different hash once, because `ops.json` no longer stores the query's `resultShape`.

### Operations you build

- **An operation the extension assembles itself, or changes after a factory returned it.** If it holds a BSON value, pass it to `encodeBsonValues`, exported with the factories from `@prisma/orm-mongo/migration` and `@prisma/orm-target-mongo/target/migration`: `encodeBsonValues({ ...createIndex(…), postcheck: [myCheck] })`. Without it, running a `migration.ts` that holds such an operation stops with `MIGRATION.INVALID_OPERATION_ENTRY`. An operation that the `toOp()` of your own `OpFactoryCall` returns is converted for you when a plan is built. Still call `encodeBsonValues` in the factory your `renderTypeScript()` names, because running the generated `migration.ts` calls that factory directly.
- **Code that reads the documents of an operation a factory returned.** When the operation has the field `valueFormat`, a value JSON cannot hold is in Extended JSON: a date in a filter is `{ $date: '…' }`. Read the values from what you gave the factory instead.

### Code that now stops

Running a `migration.ts` refuses `undefined`, a filter that is not a document, an instance of a class that is not a BSON type, a regular expression with a flag other than `i`, `m` and `s`, and Extended JSON written by hand such as `{ $oid: '…' }`. The message gives the path of the value and what to write instead.
