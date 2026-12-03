---
changes:
  - id: other-sql-contract-lists-required-capabilities
    summary: |
      A MySQL, MariaDB or SQLite contract now lists every capability it requires, and the list is required. A contract an extension ships or builds in its tests writes it in `defineContract`: `defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }, ...)`, with MariaDB's `mariadb10_11` and `mariadbDriver` or SQLite's `sqlite3_38` and `sqliteDriver`. A Prisma schema's config entry becomes `{ path, requiredCapabilities: [...] }`, and `prismaContract(path, options)` takes `requiredCapabilities` in its options. Then run `prisma contract emit` and sign each test database again with `prisma db sign`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:mysql|mariadb|sqlite)/(?:config|contract-builder)[''"]'
        - '\bprismaContract\s*\('
  - id: components-declare-no-provided-capabilities
    summary: |
      No component adds what it provides to a contract's required capabilities any more. `ComponentMetadata` has no `capabilities` member, so control descriptors, pack refs and runtime target descriptors that declare one no longer type-check; runtime adapter and runtime driver descriptors keep it, for the client's connection check. `ControlStack` and `ContractSourceContext` have no `capabilities` member: a contract source takes its list from its own options. `CapabilityContributor`, `unionCapabilityKeys` and `capabilityKeysDeclaredBy` are removed, and `ContractInput.adapter` holds only `types`.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '\bcapabilities\s*:'
        - '\.capabilities\b'
        - '\b(?:CapabilityContributor|unionCapabilityKeys|capabilityKeysDeclaredBy)\b'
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
      Signing, verifying and migrating now refuse a database older than MySQL 8.4, MariaDB 10.11 or SQLite 3.38, including Aurora MySQL 3, TiDB, Vitess, PlanetScale and a server behind ProxySQL unless its `mysql-select_version_forwarding` setting is on. Run an extension's tests against a supported version.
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

A Prisma schema's entry in the database's `defineConfig` is `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...sqlite3_38, ...sqliteDriver] }`. A source built with `prismaContract(path, options)` passes `requiredCapabilities` in its options; without it the contract requires nothing. A contract without the list in `defineContract` or a config entry fails to type-check, and is refused at run time.

Then run `prisma contract emit` for each contract the extension ships, and sign each test database again with `prisma db sign`: the profile hash changes, the storage hash does not.

## `components-declare-no-provided-capabilities`

A contract's required capabilities are what its author writes. The control stack, contract emit and the SQL family no longer add the target's or adapter's capabilities to them.

- Remove `capabilities` from control descriptors, pack refs and runtime target descriptors the extension writes. `ComponentMetadata` no longer has the member, so a descriptor that declares it fails to type-check.
- Runtime adapter and runtime driver descriptors keep `capabilities`, and their instances keep `profile.capabilities` and `capabilities`. The client checks the contract's `conn.` keys against them.
- A contract source no longer finds `capabilities` on `ContractSourceContext`, and a control stack no longer has `capabilities`. A source that read them takes the list from its own options and writes it to the contract.
- `unionCapabilityKeys` and `capabilityKeysDeclaredBy` (`@prisma/orm-framework/components`) and `CapabilityContributor` (`@prisma/orm-family-sql/contract-ts/contract-builder`) are removed. Merge lists with a spread and `new Set`. A `defineContract` built on the SQL family's builder takes no adapter capabilities; `ContractInput.adapter` holds only `types`.

## `other-sql-adapter-capability-exports-removed`

`mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed. Spread the version list and the driver list instead.

## `other-sql-capability-keys-removed`

`db.limit`, `db.orderBy`, `db.foreignKeys` and `db.enums` are no longer capability keys on these databases. Remove code that reads or writes them.

## `other-sql-oldest-supported-version-enforced`

`prisma db sign`, `db verify`, `db migrate`, `db update` and `db init` read the database's version and refuse one older than MySQL 8.4, MariaDB 10.11 or SQLite 3.38. Aurora MySQL 3, TiDB, Vitess and PlanetScale report a MySQL 8.0 version and are refused. ProxySQL answers `SELECT VERSION()` itself unless its `mysql-select_version_forwarding` setting is on. Run an extension's tests against a supported version.
