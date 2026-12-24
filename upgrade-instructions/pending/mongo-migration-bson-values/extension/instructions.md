---
changes:
  - id: mongo-migration-bson-values
    summary: |
      A MongoDB operation stores the BSON values of its documents as MongoDB Extended JSON and says so in a new field, `values`. An extension that ships MongoDB migrations holding such a value needs an application on this release or a later one, and one that assembles operations itself passes them to `storeBsonValues`.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '@prisma/orm-(?:mongo|target-mongo|family-mongo)/'
---

## `mongo-migration-bson-values`

This applies only to an extension that ships MongoDB migrations, or builds MongoDB migration operations. 8.0.1 lost the BSON values (a date, an `ObjectId`, a regular expression, a `Long`, …) written in a MongoDB `migration.ts`. This release stores them in `ops.json` as MongoDB Extended JSON, with the field `"values": "extendedJson"` on the operation.

### Migrations you ship

Read the filters, updates, pipelines, checks, validators and partial indexes of each `migration.ts`.

- **Only strings, whole and decimal numbers, booleans, `null`, and operators such as `{ $regex: '^a' }`.** Nothing to do. The migration keeps its content and hash.
- **A date, an `ObjectId`, `Decimal128`, `Int32`, `Double`, `Binary`, `UUID`, `Timestamp`, a `BSONSymbol`, a `Buffer`, or a `Code` without a scope.** 8.0.1 refused the migration with `does not match computed hash`, so no application has applied it. Run `node <migration folder>/migration.ts` with this release, and ship what it writes.
- **Anything else, and none of the values above:** a regular expression, a `Long`, a `BSONRegExp`, a `Uint8Array`, a `Code` with a scope, `NaN`, `Infinity`, a `MinKey`, a `MaxKey`, `undefined`, a function, an instance of another class, or Extended JSON written by hand such as `{ $oid: '…' }`. 8.0.1 applied the migration with another value: `{}` for a regular expression, an object `{ "low": …, "high": … }` for a `Long`, no key at all for `undefined`, a subdocument for `{ $oid: '…' }`. Applications may have applied it, so do not change it or run its `migration.ts` again. Correct its effect in a new migration.
- **Any migration with the field `values`.** 8.0.1 refuses it. In the extension's `package.json`, raise the peer dependency on `@prisma/orm-mongo` (or on `@prisma/orm-target-mongo`) to the release you are upgrading to.
- **A shipped migration whose data transform uses a query built with the typed query builder.** It works as before. Do not run its `migration.ts` again: that writes a different hash once, because `ops.json` no longer stores the query's `resultShape`.

### Operations you build

- **An operation the extension assembles itself, or changes after a factory returned it.** If it holds a BSON value, pass it to `storeBsonValues`, exported with the factories from `@prisma/orm-mongo/migration` and `@prisma/orm-target-mongo/target/migration`: `storeBsonValues({ ...createIndex(…), postcheck: [myCheck] })`. Without it, running a `migration.ts` that holds such an operation stops with `MIGRATION.INVALID_OPERATION_ENTRY`. An operation that the `toOp()` of your own `OpFactoryCall` returns is converted for you when a plan is built.
- **Code that reads the documents of an operation a factory returned.** When the operation has the field `values`, a value JSON cannot hold is in Extended JSON: a date in a filter is `{ $date: '…' }`. Read the values from what you gave the factory instead.

### Code that now stops

Running a `migration.ts` refuses `undefined`, an instance of a class that is not a BSON type, a regular expression with a flag other than `i`, `m` and `s`, and Extended JSON written by hand such as `{ $oid: '…' }`. The message gives the path of the value and what to write instead.
