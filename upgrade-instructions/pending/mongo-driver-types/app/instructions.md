---
changes:
  - id: mongo-driver-types-path-removed
    summary: |
      The import path `@prisma/orm-family-mongo/value/mongodb-types` is removed, with its types `CollationOptions`, `CreateCollectionOptions`, `CreateIndexesOptions` and `IndexSpecification`, which came from the `mongodb` driver. For a collation, use `MongoCollation` from `@prisma/orm-family-mongo/value`; import the other three from `mongodb`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '@prisma/orm-family-mongo/value/mongodb-types'
  - id: mongo-collation-fields-readonly
    summary: |
      The fields of a `collation` in the MongoDB types, such as `MongoIndex` and the options that create an index or a collection, are `readonly`. Build a collation in one expression instead of assigning to its fields.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '^(?=[\s\S]*@prisma/orm-)[\s\S]*(?:\.\s*(?:locale|caseLevel|caseFirst|strength|numericOrdering|alternate|maxVariable|backwards|normalization)\b|\[[''"](?:locale|caseLevel|caseFirst|strength|numericOrdering|alternate|maxVariable|backwards|normalization)[''"]\])\s*(?:\?\?|\|\||&&)?=(?![=>])'
        - '^(?=[\s\S]*@prisma/orm-)[\s\S]*\bdelete\s[^;\n]*(?:\.(?:locale|caseLevel|caseFirst|strength|numericOrdering|alternate|maxVariable|backwards|normalization)\b|\[[''"](?:locale|caseLevel|caseFirst|strength|numericOrdering|alternate|maxVariable|backwards|normalization)[''"]\])'
  - id: mongo-control-driver-instance-without-db
    summary: |
      `MongoControlDriverInstance` from `@prisma/orm-family-mongo/lowering` no longer has `db`. Read the database with `extractDb(driver)` from `@prisma/orm-target-mongo/adapter/control`, and type a control driver you write as `MongoControlDriverWithDb` from the same path. `isMongoControlDriver` from the same path now returns `false` for a driver that has no `db`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bMongoControlDriverInstance\b'
        - '\bisMongoControlDriver\b'
---

## `mongo-driver-types-path-removed`

Replace each import from `@prisma/orm-family-mongo/value/mongodb-types`:

| Type | Now |
| --- | --- |
| `CollationOptions` | `MongoCollation` from `@prisma/orm-family-mongo/value`. It has the same nine fields, but `readonly`; see the next section. |
| `CreateCollectionOptions`, `CreateIndexesOptions`, `IndexSpecification` | The type of the same name from `mongodb`. List `mongodb` in your `package.json`. |

```ts
// Before
import type { CollationOptions } from '@prisma/orm-family-mongo/value/mongodb-types';

// After
import type { MongoCollation } from '@prisma/orm-family-mongo/value';
```

`@prisma/orm-family-mongo` no longer installs `mongodb`. If your application imports `mongodb` and does not list it, add it.

## `mongo-collation-fields-readonly`

The fields of every `collation` in our MongoDB types are now `readonly`: on `MongoIndex`, on the schema types, and on the options and commands that create an index or a collection, delete documents or run an aggregation. Code that assigns to one stops compiling, also when it never imported the removed path. Build the object in one expression:

```ts
import type { MongoCollation } from '@prisma/orm-family-mongo/value';

// Before
// const collation: CollationOptions = { locale: 'fr' };
// if (ignoreCase) collation.strength = 2;

// After
const collation: MongoCollation = { locale: 'fr', ...(ignoreCase ? { strength: 2 } : {}) };
```

The property that holds a collation is `readonly` too, so a changed copy goes into a new `MongoIndex` or schema node:

```ts
if (index.collation) {
  index = new MongoIndex({ ...index, collation: { ...index.collation, strength: 2 } });
}
```

A search can't find every form of such an assignment. The type check after the upgrade does: it reports each one with `TS2540`, or `TS2704` for a `delete`.

## `mongo-control-driver-instance-without-db`

Where code reads `db` from a value typed `MongoControlDriverInstance`, pass the driver to `extractDb`. List `@prisma/orm-target-mongo` in your `package.json` if it is not there.

```ts
import type { MongoControlDriverInstance } from '@prisma/orm-family-mongo/lowering';
import { extractDb } from '@prisma/orm-target-mongo/adapter/control';

function collectionsOf(driver: MongoControlDriverInstance) {
  // Before: driver.db.listCollections()
  return extractDb(driver).listCollections();
}
```

After `isMongoControlDriver(driver)` returns `true`, `driver.db` is still typed.

A control driver of your own, or a test double, must have `db`; without it, `isMongoControlDriver` returns `false` and `extractDb` throws `CONFIG.VALIDATION_FAILED`. If you typed it `MongoControlDriverInstance`, the compiler now rejects `db` in an object literal. Keep `db` and change the type:

```ts
import type { MongoControlDriverWithDb } from '@prisma/orm-target-mongo/adapter/control';

// Before: const driver: MongoControlDriverInstance = {
const driver: MongoControlDriverWithDb = {
  familyId: 'mongo',
  targetId: 'mongo',
  db,
  async *execute<Row>(): AsyncIterable<Row> {},
  async run() {},
  async close() {},
};
```

Change `implements MongoControlDriverInstance` on a class in the same way, so that the compiler checks that it has `db`.
