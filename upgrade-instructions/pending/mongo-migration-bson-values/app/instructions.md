---
changes:
  - id: mongo-migration-bson-values
    summary: |
      A MongoDB migration keeps every BSON value written in `migration.ts`: `ops.json` stores a date, an ObjectId, a regular expression, a `Long` and so on as MongoDB Extended JSON, where 8.0.1 and the release candidates before it lost them. 8.0.1 refuses a migration written this way, so upgrade everyone who runs migrations, and the deploy, before you write one. Migrations in which 8.0.1 lost a value have to be found and written again, or their effect on the data checked.
    detection:
      glob: "**/*.{prisma,ts}"
      matches:
        - '@prisma/orm-mongo/(?:target/)?migration'
        - '["''`]\$(?:oid|date|number(?:Int|Long|Double|Decimal)|binary|timestamp|regularExpression|code|symbol|minKey|maxKey|uuid)["''`]'
---

## `mongo-migration-bson-values`

This applies to a project with MongoDB migrations (`migration.ts` imports from `@prisma/orm-mongo/…`). Only the last point under *Code that now stops*, about field names, applies to every MongoDB project, and there a match on a name such as `$date` counts only when it is the stored name of a field in a MongoDB contract.

Below, "8.0.1" stands for that release (`8.0.1-ea.0` for the MongoDB packages) and the release candidates before it, which lost the values in the same way.

### Upgrade everyone first

Upgrade the whole team, and whatever runs `prisma db migrate` in your deploy, before anyone writes a migration that holds a BSON value, or a check by hand that compares in one of the ways listed under *Code that now stops*. 8.0.1 refuses such a migration before it runs any of the application's operations, with `valueFormat must be removed` and advice that ends "Otherwise Prisma wrote an operation it cannot read, which is a bug in Prisma: please report it with the operation." It is not a bug: upgrade Prisma where you see it. Running a `migration.ts` with 8.0.1 writes the old form again, which loses the value.

It does not refuse such a check, also not in a migration written with the new release. It still answers the old way: it can skip an operation that MongoDB's answer would run, or run one it would skip, without saying so.

### Find the migrations in which 8.0.1 lost a value

Read each `migration.ts` that imports from `@prisma/orm-mongo/…`. Look inside the filters, updates, pipelines, checks, validators and partial indexes, and follow variables to their value. A plain string, whole or decimal number other than `-0`, boolean or `null`, and an operator such as `{ $toDate: '…' }` or `{ $regex: '^a' }`, was stored correctly.

**Group 1: 8.0.1 refused the migration.** `db migrate` stopped with `MIGRATION.CONTRACT_SPACE_VIOLATION` and `does not match computed hash`, so no database has applied it.

- `new Date(…)`, `ObjectId`, `Decimal128`, `Int32`, `Double`, `Binary`, `UUID`, `Timestamp`, `BSONSymbol`, `DBRef`, `Buffer`, and a `Code` without a scope.
- A `BigNumber`, and an instance of any other class whose `toJSON` method gives something else than the object's own fields, such as `URL`. (If a database has applied the migration, it belongs to group 2.)

(A `bigint` never got this far: 8.0.1 could not write an `ops.json` that holds one.)

**Group 2: 8.0.1 applied the migration with another value.**

| In `migration.ts` | What 8.0.1 stored | Effect in a filter | Effect in an update |
| --- | --- | --- | --- |
| `/^a/` | `{}` | Matches only documents whose field is an empty object, or an array that holds one | Stores an empty object |
| `new BSONRegExp(…)`, `new Long(…)`, `Long.fromString(…)`, a `Code` with a scope | An object with the fields of the class, such as `{ "low": 5, "high": 0, "unsigned": false }` | Matches no number or text | Stores that object |
| `new Uint8Array(…)` | `{ "0": 1, "1": 2 }` | Matches no binary value | Stores that object |
| `new MinKey()`, `new MaxKey()` | `{}` | Compares with an empty object | Stores an empty object |
| `-0` | `0` | The same: MongoDB takes the two for equal | Stores `0` |
| `NaN`, `Infinity` | `null` | Matches documents where the field is `null` or missing | Stores `null` |
| `undefined` or a function | Nothing: the key is gone (in an array, `null`) | `{ _id: undefined }` becomes `{}`, which selects every document in the collection | Does not set the field |
| Extended JSON written by hand, such as `{ $oid: '…' }` | The same object | MongoDB refuses it as an unknown operator, so the migration stopped there | Stores that object |
| An instance of any other class | An object with its fields | Matches no value you meant | Stores that object |

In a validator or a partial index, the condition is the wrong one in the same way: it checks or covers other documents than it says. In the `check` of a data transform, a filter that matches nothing makes `db migrate` skip the transform, although the migration counts as applied.

A migration that holds values of both groups belongs to group 1.

### Repair group 1

Do this first, because `db migrate`, `migration status`, `migration plan` and `migration new` refuse the project while one of these is in it. Run `node <migration folder>/migration.ts` with the new release, and commit the `ops.json` and `migration.json` it writes. 8.0.1 refuses the repaired files too, so everyone has to be upgraded first. If it stops with `MIGRATION.INVALID_OPERATION_ENTRY`, the message names the value and what to write instead: for a `DBRef`, the document `{ $ref: '…', $id: … }`, with its `$db` and other fields if it has them, and for a `BigNumber`, `new Decimal128(value.toFixed())`.

### Repair group 2

Ask the user which databases the project has. For each, run `prisma migration status --db <url>`, which marks each migration as applied or pending, and shows the contract the database is at. A migration that has neither mark also counts as applied when it leads to that contract or comes before it: the mark is missing after `prisma db sign`, `prisma db update` or a signature written by hand. The contract doesn't tell this for a migration that starts and ends at the same one, because it changes only data: without a mark, it counts as applied only if the `invariants` in `db.prisma_signatures.findOne({ _id: 'app' })` hold every entry of `providedInvariants` in its `migration.json`. If it provides none, or this stays unclear, count it as not applied when you look for databases that still have to run it (step 3 below), and as applied when you decide whether it may be edited. One marked `pending, runs again` has been applied there before, so treat it as applied.

- **Every database shows the migration as pending.** Repair it as in group 1. First ask the user whether `db migrate` ever stopped part way in this migration: on MongoDB, the operations before the failure then stay applied, with the wrong value. If it did, look at that database's data as in steps 1 and 2 below, and correct it before `db migrate` runs the repaired migration there.
- **A database has applied it.** Leave its files as they are, and do not run its `migration.ts` again. Then:
  1. Look at the database for the effects above: documents a filter should have selected and did not, a data transform that was skipped, a validator or an index that differs from `migration.ts`, objects, `{}` or `null` where a value belongs, and, for `undefined` in a filter, documents changed or deleted that should not have been.
  2. Tell the user what you found, and agree on a correction before you change any data. It goes in a new migration. The Prisma 8 skill says how, in its reference on deployed migrations under *Change what a deployed migration did*. The database can also stop at a later migration because of the wrong data, for example with `MIGRATION.PRECHECK_FAILED`. The new migration then never gets its turn. If no database has applied that later migration, put the correction first in it. If some database has, put the correction in a new migration that goes around that later one, as step 3 says.
  3. **Look at every database that has not applied the migration yet,** such as production or a new environment. `db migrate` runs the old migration there with the wrong value, and no error stops it. The table above says what it does.
     - Nothing special is needed if the new migration of step 2 can correct that afterwards. This is the usual case: on an empty database an update finds no documents, and the new migration corrects a validator or an index. A filter that holds `{}` for a regular expression selects documents whose field is an empty object, or an array that holds one. Run the stored filter with `find` first, because a delete removes such documents for good, and look whether an earlier migration that is still pending there writes any.
     - Otherwise do not run `db migrate` on that database yet. This is so if the old migration does harm there that cannot be undone, stops there, or a later migration depends on what it did wrongly. For example, with `undefined` as the only key of a filter, it changes or deletes every document in the collection, on an empty database also those that an earlier migration writes. Go around the old migration with a new one: the Prisma 8 skill has the steps, in its reference on deployed migrations under *Go around a migration that a database has applied*.

If the `migration.json` or `ops.json` of an applied group 2 migration is damaged, restore it from version control, also where an error message offers to run `migration.ts`.

### Migrations of an extension

A folder `migrations/<extension id>/` holds copies of the migrations that the extension ships, without a `migration.ts`. If one of them has a problem described on this page, report it to the extension's author, and do not run `prisma db migrate`, `prisma db update` or `prisma db init` on a database that has not applied it, before the author's release is in your project: all three run the extensions' migrations, too. Install the release, run `prisma contract emit`, and commit the result. Before the real run, `prisma db migrate --dry-run --db <url>`, with the same `--to` as the real run, has to show the route that the author's release describes: without the old migration if the release goes around it, or otherwise the old one and then its correction.

If the author repaired a migration that 8.0.1 refused (group 1), so that no database has applied it, the repaired one does not replace the copy you have. Then delete `migrations/<extension id>/<migration folder>` before you run `prisma contract emit`.

### Queries made with the typed query builder

A data transform whose `check` reads with the typed query builder, such as `query.from('users').match(…).build()`, works as before and needs no change, when the query holds only values JSON holds. (With a date or an ObjectId it belongs to group 1.) But running its unchanged `migration.ts` with the new release writes a different hash once, because `ops.json` no longer stores the query's `resultShape`. So do not run the `migration.ts` of such a migration again when a database has applied it. If its `migration.json` or `ops.json` is damaged, restore it from version control.

A write made with that builder, such as `updateMany`, is still refused by `db migrate`. Use `rawUpdateMany` for the `run`.

### Code that now stops

Running a `migration.ts` now refuses, with `MIGRATION.INVALID_OPERATION_ENTRY`, a value that MongoDB cannot store or that would not mean what it says. Change such a value only in a migration that no database has applied. Leave an applied one as it is.

- **`undefined`, also as the `filter` of a factory such as `unsetField`, a function, or an instance of a class that is not a BSON type.** Write the value that is missing. Do not only leave the key out: without it a filter, a `$pull` or a validator means something else. If a factory's `filter` was `undefined` to mean every document, leave `filter` out, or pass `{}`.
- **A regular expression with a flag other than `i`, `m` and `s`.** Only these mean the same in MongoDB. Write it without the flag, `/é/` for `/é/u`, and check that the pattern still matches what it should.
- **Extended JSON written by hand,** such as `{ $oid: '…' }` or `{ $date: '…' }`. In an update, 8.0.1 stored it as a subdocument. (In an operation that has the field `valueFormat` already, it is taken for a stored value, and refused only if it is not in the form Prisma writes.) Write `new ObjectId('…')` or `new Date('…')`. The classes are exported from `@prisma/orm-mongo/bson`.
- **An operation assembled by hand, or changed after a factory such as `createIndex` returned it, that holds a BSON value.** Pass it to `encodeBsonValues`, exported with the factories from `@prisma/orm-mongo/migration` and `@prisma/orm-mongo/target/migration`: `encodeBsonValues({ ...createIndex(…), postcheck: [myCheck] })`.
- **A check written by hand that compares in one of the ways below.** Checks now compare as MongoDB does, also in a migration that 8.0.1 wrote. (One difference stays, as in 8.0.1: a check compares an array as a whole, so `{ tags: 'a' }` does not match `tags: ['a', 'b']`.) Look at each hand-written `check.filter`, `precheck` and `postcheck` in the migrations that some database has not applied yet. A migration a database has applied is not checked there again. The checks Prisma writes are not affected, except that of an index whose filter compares with a reference that names its database (`$db`): `db migrate` builds the index, and then stops at this check on every run. Because the same files can now run or skip an operation that 8.0.1 did not, a new environment can end up with other data than a database 8.0.1 migrated: where you find such a check, compare the data of the two, and tell the user what differs.
  - With `null`, by `$eq`, `$ne`, `$in`, `$gte` or `$lte`: a missing field now equals `null`. If the check is about whether the field is there, write it with `$exists` (`MongoExistsExpr.exists('field')` or `MongoExistsExpr.notExists('field')`, imported from `@prisma/orm-mongo/query-ast/execution`).
  - By `$gt`, `$gte`, `$lt` or `$lte`, between values of different types, such as a date with a `null`: this no longer matches. (Two numbers of different types are still compared by value.) Check that the operation still runs when it should.
  - In one of these ways, `db migrate` now stops with `MIGRATION.OPERATION_UNSUPPORTED`. Put the condition in the `$match` of the check's query instead, where MongoDB evaluates it.
    - By `$gt`, `$gte`, `$lt` or `$lte` with `MinKey`, `MaxKey`, `NaN`, a document, an array, a `Code` or a regular expression.
    - By `$in` with a regular expression.
    - By `$gt`, `$gte`, `$lt` or `$lte` with a date, where a document holds a date outside JavaScript's range, such as the largest date MongoDB can hold.
    - With `null`, where a document holds the deprecated BSON type Undefined.
    - With a reference that the MongoDB driver reads alike for two documents, `{ $ref: 'fs.files', … }` and `{ $ref: 'files', $db: 'fs', … }`: a check of its `$ref` or `$db`, or one that compares a value holding such a reference with a whole document or array.

  If no database has applied the migration, change the check in its `migration.ts`, and run the file again. If one has, leave its files as they are. Where another database still has to run it, and the check stops `db migrate` there, or its answer lets an operation do harm there that cannot be undone, go around the migration, as step 3 of *Repair group 2* says. Which documents the check's query returns can decide whether it stops, so the same migration can pass on one database and stop on another. Look at what has run: operations before the check may have, and so has the check's own operation if the check is its postcheck. A data transform's `check` is evaluated before and after its `run`.
- **A field whose stored name is a key of Extended JSON:** `$oid`, `$date`, `$numberInt`, `$numberLong`, `$numberDouble`, `$numberDecimal`, `$binary`, `$timestamp`, `$regularExpression`, `$code`, `$symbol`, `$minKey`, `$maxKey` or `$uuid`. `migration plan`, `db init` and `db update` stop on it when they write the validator of that collection, also in a project without migrations. Give the field another stored name in the contract (`@map` in a Prisma schema). Prisma does not move the values already stored under the old name, so tell the user before you do this.
