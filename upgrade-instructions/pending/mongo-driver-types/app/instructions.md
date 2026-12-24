---
changes:
  - id: mongo-driver-types-path-removed
    summary: |
      The import path `@prisma/orm-family-mongo/value/mongodb-types` is removed, with its types `CollationOptions`, `CreateCollectionOptions`, `CreateIndexesOptions` and `IndexSpecification`, which came from the `mongodb` driver. For a collation, use `MongoCollation` from `@prisma/orm-family-mongo/value`; import the other three from `mongodb`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '@prisma/orm-family-mongo/value/mongodb-types'
  - id: mongo-control-driver-instance-without-db
    summary: |
      `MongoControlDriverInstance` from `@prisma/orm-family-mongo/lowering` no longer has `db`. Read the database with `extractDb(driver)` from `@prisma/orm-target-mongo/adapter/control`. `isMongoControlDriver` from the same path now returns `false` for a driver that has no `db`.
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
| `CollationOptions` | `MongoCollation` from `@prisma/orm-family-mongo/value`. It has the same fields, all `readonly`, so build the object in one expression instead of assigning to its fields. |
| `CreateCollectionOptions`, `CreateIndexesOptions`, `IndexSpecification` | The type of the same name from `mongodb`. List `mongodb` in your `package.json`. |

```ts
// Before
import type { CollationOptions } from '@prisma/orm-family-mongo/value/mongodb-types';

// After
import type { MongoCollation } from '@prisma/orm-family-mongo/value';
```

`@prisma/orm-family-mongo` no longer installs `mongodb`. If your application imports `mongodb` and does not list it, add it.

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

After `isMongoControlDriver(driver)` returns `true`, `driver.db` is still typed. A control driver of your own, or a test double, must have `db` for that function to accept it; without it, `extractDb` throws `CONFIG.VALIDATION_FAILED`.
