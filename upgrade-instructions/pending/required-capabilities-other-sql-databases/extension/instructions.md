---
changes:
  - id: other-sql-contract-lists-required-capabilities
    summary: |
      A MySQL, MariaDB or SQLite contract now lists every capability it requires, and the list is required. A contract an extension ships or builds in its tests writes it in `defineContract`: `defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }, ...)`, with MariaDB's `mariadb10_11` and `mariadbDriver` or SQLite's `sqlite3_38` and `sqliteDriver`. A Prisma schema's config entry becomes `{ path, requiredCapabilities: [...] }`, and `prismaContract(path, options)` takes `requiredCapabilities` in its options. Then run `prisma contract emit` and sign each existing test database again with `prisma db sign --no-advance-ref`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:mysql|mariadb|sqlite)/(?:config|contract-builder)[''"]'
        - '\bprismaContract\s*\('
  - id: components-declare-no-provided-capabilities
    summary: |
      No component adds what it provides to a contract's required capabilities any more. `ComponentMetadata` has no `capabilities` member, so control descriptors, pack refs and runtime target descriptors that declare one no longer type-check; runtime adapter and runtime driver descriptors keep it, for the client's connection check. `ControlStack` and `ContractSourceContext` have no `capabilities` member: a contract source takes its list from its own options and writes it to the contract's `requiredCapabilities`. `CapabilityContributor` and `unionCapabilityKeys` are removed, and `ContractInput.adapter` holds only `types`. A third-party target exports a table of what each version provides, and its facade a list per version and the driver's list, as the built-in targets do.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '\b(?:CapabilityContributor|unionCapabilityKeys)\b'
        - '\b(?:stack|context|ctx)\.capabilities\b'
        - '\badapter\s*:\s*\{[^}]*\bcapabilities\b'
  - id: other-sql-adapter-capability-exports-removed
    summary: |
      `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed. Replace a spread of one with the database version's list and the driver's, such as `[...mysql8_4, ...mysqlDriver]`. The MySQL, MariaDB and SQLite adapters declare no capabilities; each driver declares `conn.interactiveTransactions`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\b(?:mysql|mariadb|sqlite)AdapterCapabilities\b'
  - id: other-sql-capability-keys-removed
    summary: |
      MySQL, MariaDB and SQLite contracts no longer list `db.limit`, `db.orderBy`, `db.foreignKeys` or `db.enums`. Nothing read them as capabilities. Remove any code that reads or writes them.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '[''"]db\.(?:limit|orderBy|foreignKeys|enums)[''"]'
  - id: other-sql-oldest-supported-version-enforced
    summary: |
      Signing, verifying and migrating now refuse a database older than MySQL 8.4, MariaDB 10.11 or SQLite 3.38, and a MySQL-compatible server that reports an older MySQL version, such as Aurora MySQL 3 or TiDB. Run an extension's tests against a supported version.
---

# MySQL, MariaDB and SQLite contracts list the capabilities they require

## `other-sql-contract-lists-required-capabilities`

A contract an extension ships, or builds in its tests, on `@prisma/orm-mysql`, `@prisma/orm-mariadb` or `@prisma/orm-sqlite`, lists every capability it requires. Each package exports, from `/contract-builder` and `/config`, the list of its oldest supported version and its driver's list: `mysql8_4` and `mysqlDriver`, `mariadb10_11` and `mariadbDriver`, `sqlite3_38` and `sqliteDriver`.

```ts
import { defineContract, sqlite3_38, sqliteDriver } from '@prisma/orm-sqlite/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...sqlite3_38, ...sqliteDriver] },
  ({ field, model, type }) => ({
    // ...
  }),
);
```

A Prisma schema's entry in the database's `defineConfig` is `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...sqlite3_38, ...sqliteDriver] }`. A source built with `prismaContract(path, options)` passes `requiredCapabilities` in its options; without it the contract requires nothing, and nothing refuses it. A contract without the list in `defineContract` or a config entry fails to type-check, and a missing or empty list is refused at run time with `CONTRACT.ARGUMENT_INVALID`.

Then run `prisma contract emit` for each contract the extension ships, and commit what it writes. The contract's profile hash, the hash of its capability list, changes; its storage hash, the hash of its tables and columns, does not. Sign each test database that existed before the change again with `prisma db sign --no-advance-ref`, since its signature records the old profile hash. A test that creates its database with `prisma db migrate` or `db init` needs no change.

## `components-declare-no-provided-capabilities`

A contract's required capabilities are what its author writes. The control stack, contract emit and the SQL family no longer add the target's or adapter's capabilities to them.

- **Control descriptors, pack refs and runtime target descriptors:** remove `capabilities`. `ComponentMetadata` no longer has the member, so a descriptor that declares it fails to type-check. What a target declared there now goes in a table of what each database version provides (see "A third-party target or driver" below). What an adapter declared there was a fact about the database or the connection, so it belongs to the target's table or the driver's list.
- **Runtime adapter and runtime driver descriptors** keep `capabilities`, and their instances keep `profile.capabilities` and `capabilities`. The client reads only the `conn.` keys from them, checking the contract's `conn.` keys against what the adapter and driver declare. A `db.` key there is read by nothing, so a runtime adapter declares no `db.` keys; the built-in SQL adapters declare none at all.
- **Contract sources:** `ContractSourceContext` and `ControlStack` no longer have `capabilities`. A source that read them takes the list from its own options and writes it to the contract's `requiredCapabilities`.
- **Removed helpers:** `unionCapabilityKeys` (`@prisma/orm-framework/components`) and `CapabilityContributor` (`@prisma/orm-family-sql/contract-ts/contract-builder`) are removed. To merge lists, spread them into a set: `[...new Set([...listA, ...listB])]`.
- **`defineContract` built on the SQL family's builder:** it takes no adapter capabilities. `ContractInput.adapter` holds only `types`, and the contract's capabilities are the `requiredCapabilities` its author passes.

### A third-party target or driver

Do what the built-in targets and drivers do:

- A target exports its table of what each version provides, keyed by version, such as `mysqlCapabilitiesByVersion` from `@prisma/orm-target-mysql/target/server-version`. Its first row is the oldest supported version.
- A driver exports what its connection provides, such as `mysqlDriverCapabilities`, and its runtime descriptor and instance declare the same list.
- The facade exports one list per row of the table, named after the database and the version, such as `mysql8_4`, and the driver's list, such as `mysqlDriver`, from `/contract-builder` and `/config`.
- For signing to check the database, the control target implements `databaseCapabilitiesNotProvided`, and its migration runner refuses a database that lacks a required capability before it changes anything.

## `other-sql-adapter-capability-exports-removed`

`mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed. Spread the version list and the driver list instead.

## `other-sql-capability-keys-removed`

`db.limit`, `db.orderBy`, `db.foreignKeys` and `db.enums` are no longer capability keys on these databases. Remove code that reads or writes them.

## `other-sql-oldest-supported-version-enforced`

`prisma db sign`, `db verify`, `db migrate`, `db update` and `db init` read the database's version and refuse one older than MySQL 8.4, MariaDB 10.11 or SQLite 3.38. A MySQL-compatible server is judged by the MySQL version it reports: Aurora MySQL 3 and TiDB report 8.0 and are refused, and so is a server behind ProxySQL when ProxySQL answers `SELECT VERSION()` itself. Run an extension's tests against a supported version.
