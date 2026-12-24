---
changes:
  - id: mongo-migration-bson-values
    summary: |
      A MongoDB migration keeps every BSON value written in `migration.ts`: `ops.json` stores a date, an ObjectId, a regular expression, a `Long` and so on as MongoDB Extended JSON, where 8.0.1 lost them. 8.0.1 refuses a migration written this way, so upgrade everyone who runs migrations, and the deploy, before you write one. Migrations in which 8.0.1 lost a value have to be found and written again, or their effect on the data checked.
    detection:
      glob: "**/migrations/**/migration.ts"
      matches:
        - '@prisma/orm-mongo/'
---

## `mongo-migration-bson-values`

This applies to a project with MongoDB migrations (`migration.ts` imports from `@prisma/orm-mongo/…`).

### Upgrade everyone first

Upgrade the whole team, and whatever runs `prisma db migrate` in your deploy, before anyone writes a migration that holds a BSON value. 8.0.1 refuses such a migration before it runs any of the application's operations, with `values must be removed` and advice that ends "Otherwise Prisma wrote an operation it cannot read, which is a bug in Prisma: please report it with the operation." It is not a bug: upgrade Prisma where you see it. Running a `migration.ts` with 8.0.1 writes the old form again, which loses the value.

### Find the migrations in which 8.0.1 lost a value

Read each `migration.ts` that imports from `@prisma/orm-mongo/…`. Look inside the filters, updates, pipelines, checks, validators and partial indexes, and follow variables to their value. A plain string, whole or decimal number, boolean or `null`, and an operator such as `{ $toDate: '…' }` or `{ $regex: '^a' }`, was stored correctly.

**Group 1: 8.0.1 refused the migration.** `db migrate` stopped with `does not match computed hash`, so no database has applied it.

- `new Date(…)`, `ObjectId`, `Decimal128`, `Int32`, `Double`, `Binary`, `UUID`, `Timestamp`, `Buffer`, and a `Code` without a scope.

**Group 2: 8.0.1 applied the migration with another value.**

| In `migration.ts` | What 8.0.1 stored | Effect in a filter | Effect in an update |
| --- | --- | --- | --- |
| `/^a/` | `{}` | Matches only documents whose field is an empty object | Stores an empty object |
| `new BSONRegExp(…)`, `new Long(…)`, `Long.fromString(…)`, a `Code` with a scope | An object with the fields of the class, such as `{ "low": 5, "high": 0, "unsigned": false }` | Matches no number or text | Stores that object |
| `new Uint8Array(…)` | `{ "0": 1, "1": 2 }` | Matches no binary value | Stores that object |
| `new MinKey()`, `new MaxKey()` | `{}` | Compares with an empty object | Stores an empty object |
| `NaN`, `Infinity` | `null` | Matches documents where the field is `null` or missing | Stores `null` |
| `undefined` or a function | Nothing: the key is gone | `{ _id: undefined }` becomes `{}`, which selects every document in the collection | Does not set the field |

A migration that holds values of both groups belongs to group 1.

### Repair group 1

Do this first, because every migration command refuses to read the project while one of these is in it. Run `node <migration folder>/migration.ts` with the new release, and commit the `ops.json` and `migration.json` it writes. If it stops with `MIGRATION.INVALID_OPERATION_ENTRY`, the message names the value and what to write instead.

### Repair group 2

Ask the user which databases the project has. For each, run `prisma migration status --db <url>`, which marks each migration as applied or pending.

- **Every database shows the migration as pending.** Ask the user whether `db migrate` ever stopped part way in this migration: on MongoDB, the operations before the failure then stay applied. If not, repair it as in group 1.
- **A database has applied it.** Leave its files as they are, and do not run its `migration.ts` again: that would write another hash, and `prisma migration status` would no longer show the migration as applied. Then:
  1. Look at the data for the effects in the table: documents a filter should have selected and did not, objects, `{}` or `null` where a value belongs, and, for `undefined` in a filter, documents changed or deleted that should not have been.
  2. Tell the user what you found, and agree on a correction before you change any data. It goes in a new migration. If the contract has not changed, the Prisma 8 skill says how to write one, in its migrations reference under *Author a migration by hand*.
  3. The migration has the same effect on a database that has not applied it yet, such as a new environment. On an empty database that is nothing. On one that holds data, tell the user before `db migrate` runs there, above all when the migration has `undefined` in a filter.

If the `migration.json` or `ops.json` of an applied group 2 migration is damaged, restore it from version control, also where an error message offers to run `migration.ts`.

### Code that now stops

Running a `migration.ts` now refuses, with `MIGRATION.INVALID_OPERATION_ENTRY`, a value that MongoDB cannot store or that would not mean what it says:

- **`undefined`, a function, or an instance of a class that is not a BSON type.** Leave the key out, or write the value the message names.
- **A regular expression with a flag other than `i`, `m` and `s`.** Only these mean the same in MongoDB. Write it without the flag, and check that the pattern still matches what it should.
- **Extended JSON written by hand,** such as `{ $oid: '…' }` or `{ $date: '…' }`. 8.0.1 stored it as a subdocument. Write `new ObjectId('…')` or `new Date('…')`. The classes are exported from `@prisma/orm-mongo/bson`. If a database has applied the migration, leave it as it is.
- **An operation assembled by hand, or changed after a factory such as `createIndex` returned it, that holds a BSON value.** Pass it to `storeBsonValues`, exported with the factories from `@prisma/orm-mongo/migration` and `@prisma/orm-mongo/target/migration`: `storeBsonValues({ ...createIndex(…), postcheck: [myCheck] })`.
