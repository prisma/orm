---
changes:
  - id: read-the-database-config
    summary: |
      A family's control instance has two new required members, `readDatabaseConfig` and `databaseConfigLocation`, and so do the SQL family's control adapter (`SqlControlAdapter`, which also gains the required `recordDatabasePolicies`), the MongoDB family's control adapter (`MongoControlAdapter`) and the MongoDB runner's `ContractSignatureOperations`. The database's policies are read from what `readDatabaseConfig` returns, never from a contract signature's `meta.policies`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(ControlFamilyInstance|SqlControlAdapter|MongoControlAdapter|MarkerOperations|ContractSignatureOperations|SqlControlFamilyInstance|MongoControlFamilyInstance)\b'
  - id: policy-helpers-renamed
    summary: |
      `compareMarkerDatabasePolicies` and `MarkerDatabasePoliciesComparison` are renamed `compareDatabasePolicies` and `DatabasePoliciesComparison`, `databasePoliciesOf` takes the database's config (`DatabaseConfigRecord`) in place of a signature, and `errorMarkerPoliciesCorrupt` is replaced by `errorDatabasePoliciesCorrupt`, whose code is `CONTRACT.DATABASE_POLICIES_CORRUPT`; a role that may not read the policies gets the new `CONTRACT.DATABASE_POLICIES_READ_FAILED`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(compareMarkerDatabasePolicies|MarkerDatabasePoliciesComparison|databasePoliciesOf|errorMarkerPoliciesCorrupt)\b'
        - 'CONTRACT\.(?:MARKER_ROW_CORRUPT|SIGNATURE_ROW_CORRUPT)'
---

# Commands read the database's policies as its config

A database records two policies, its change policy and its data protection policy, for the whole database. On PostgreSQL they are the one row of `prisma.config`; on SQLite, MySQL, MariaDB and MongoDB they are still under `meta.policies` in the application space's contract signature. Until this release, the framework read them from the application space's signature, and the PostgreSQL adapter presented `prisma.config` as that signature's `meta.policies`. Now a family reads them as the database's config, one record for the whole database, and a signature read carries no policies on PostgreSQL.

## `read-the-database-config`

These changes reach code that implements a family, a target's control adapter or a migration runner outside Prisma, from `@prisma/orm-framework/components/control`, `@prisma/orm-family-sql/family/control-adapter`, `@prisma/orm-family-mongo/family/control-adapter` and the paths that re-export them. Code that only calls a family or a control client is not affected, apart from `ControlClient`, which gains `readDatabaseConfig()`.

- **`ControlFamilyInstance`** gains `readDatabaseConfig({ driver })`, which returns a `DatabaseConfigRecord`, `{ policies }`, where `policies` is the value the database records, unparsed, or `undefined` when it records none; and `databaseConfigLocation`, a string that names where the database records it, for messages, as `signatureLocation` names where it keeps the contract signatures. A family whose control adapter reads the config, as the built-in SQL and MongoDB families' do, forwards both to the adapter it created from the stack:

  ```ts
  get databaseConfigLocation(): string {
    return controlAdapter.databaseConfigLocation;
  },
  async readDatabaseConfig({ driver }) {
    return controlAdapter.readDatabaseConfig(driver);
  },
  ```

- **`SqlControlFamilyInstance`** and **`MongoControlFamilyInstance`** extend `ControlFamilyInstance`, so they gain the same two members. `SqlControlFamilyInstance` also gains `recordDatabasePolicies({ driver, policies })`. Code that implements either type itself, such as a test double, adds them; code that uses the family instances `@prisma/orm-family-sql` and `@prisma/orm-family-mongo` create needs no change.

- **`SqlControlAdapter`** gains `databaseConfigLocation`, `readDatabaseConfig(driver)` and `recordDatabasePolicies(driver, policies)`. A target that keeps the policies in the application space's signature, as the built-in SQLite and MySQL adapters do, builds the record from that signature, names it in `databaseConfigLocation`, and sets them there, keeping the rest of its `meta` and leaving its signature as it is:

  ```ts
  import {
    APP_SPACE_ID,
    DATABASE_POLICIES_META_KEY,
    type DatabaseConfigRecord,
  } from '@prisma/orm-framework/components/control';

  // In the adapter class, where `SIGNATURE_TABLE` is the name of the target's own signature table:
  readonly databaseConfigLocation = `the application space's contract signature in ${SIGNATURE_TABLE}`;

  async readDatabaseConfig(driver): Promise<DatabaseConfigRecord> {
    const signature = await this.readSignature(driver, APP_SPACE_ID);
    return { policies: signature?.meta[DATABASE_POLICIES_META_KEY] };
  }
  ```

  `recordDatabasePolicies` refuses when the database has no application signature. A runner whose run changes only the policies calls it through the family (`SqlControlFamilyInstance.recordDatabasePolicies({ driver, policies })`) and signs nothing, as the built-in runners do.

- **`MongoControlAdapter`** gains `databaseConfigLocation` and `readDatabaseConfig(driver)`, and the runner's **`ContractSignatureOperations`** gains `databaseConfigLocation` and `readDatabaseConfig()`. Build them the same way, from the application space's signature.

- A runner's check of the policies under its lock reads `readDatabaseConfig` and compares with `compareDatabasePolicies`. The SQL family's `checkDatabasePoliciesHeld` does this for you.

## `policy-helpers-renamed`

- Rename `compareMarkerDatabasePolicies` to `compareDatabasePolicies`, and the type `MarkerDatabasePoliciesComparison`, which it returns, to `DatabasePoliciesComparison`. `compareDatabasePolicies` now takes the database's config in place of a contract signature: pass what `readDatabaseConfig` returns. Code that holds a signature of a target that keeps the policies there passes `{ policies: signature.meta[DATABASE_POLICIES_META_KEY] }`.
- `databasePoliciesOf(config)` takes the same record. Its reason for policies that are not valid no longer names `meta.policies`.
- Replace `errorMarkerPoliciesCorrupt({ why, space, markerLocation })` with `errorDatabasePoliciesCorrupt({ why, databaseConfigLocation })`, from `@prisma/orm-framework/errors/execution`. Its code is `CONTRACT.DATABASE_POLICIES_CORRUPT`, not `CONTRACT.SIGNATURE_ROW_CORRUPT`, and its payload is `{ databaseConfigLocation }`. A target that reads the policies from a store of its own reports a read it cannot make with `errorDatabasePoliciesReadFailed({ why, databaseConfigLocation, cause })`, code `CONTRACT.DATABASE_POLICIES_READ_FAILED`. Tests that expected `CONTRACT.SIGNATURE_ROW_CORRUPT` for policies that are not valid expect `CONTRACT.DATABASE_POLICIES_CORRUPT`; `CONTRACT.SIGNATURE_ROW_CORRUPT` still means a signature row that cannot be decoded.
