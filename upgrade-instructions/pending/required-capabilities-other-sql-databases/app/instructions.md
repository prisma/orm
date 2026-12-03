---
changes:
  - id: other-sql-contract-lists-required-capabilities
    summary: |
      A MySQL, MariaDB or SQLite contract now lists every capability it requires, where the contract is written, and the list is required. A TypeScript contract writes it in `defineContract`: `defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }, ...)`. A Prisma schema's config entry becomes `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...mysql8_4, ...mysqlDriver] }`. MariaDB's lists are `mariadb10_11` and `mariadbDriver`, SQLite's `sqlite3_38` and `sqliteDriver`; import them beside `defineContract` or `defineConfig`. A contract without the list is a type error, and is refused when the config is loaded. Then run `prisma contract emit` and sign each database again with `prisma db sign`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:mysql|mariadb|sqlite)/(?:config|contract-builder)[''"]'
  - id: other-sql-hand-built-config-lists-capabilities
    summary: |
      A config that builds a MySQL, MariaDB or SQLite contract source with `prismaContract(path, options)` from `@prisma/orm-family-sql/contract-psl/provider`, rather than through the database's `defineConfig`, passes `requiredCapabilities` in its options. Without it the contract requires nothing: nothing adds the adapter's list any more.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprismaContract\s*\('
  - id: other-sql-adapter-capability-exports-removed
    summary: |
      `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed. Replace a spread of one with the database version's list and the driver's, such as `[...mysql8_4, ...mysqlDriver]`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:mysql|mariadb|sqlite)AdapterCapabilities\b'
  - id: other-sql-capability-keys-removed
    summary: |
      MySQL, MariaDB and SQLite contracts no longer list `db.limit`, `db.orderBy`, `db.foreignKeys` or `db.enums`. Nothing read them as capabilities. Remove them from any list written by hand. The ORM client's `db.enums` accessor is unrelated and unchanged.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,json}"
      matches:
        - '[''"]db\.(?:limit|orderBy|foreignKeys|enums)[''"]'
  - id: other-sql-oldest-supported-version-enforced
    summary: |
      `prisma db sign`, `db verify`, `db migrate`, `db update` and `db init` now refuse a database older than the oldest version Prisma supports: MySQL 8.4, MariaDB 10.11, SQLite 3.38. This refuses MySQL 8.0, MariaDB before 10.11, Aurora MySQL 3, TiDB, Vitess and PlanetScale, which report a MySQL 8.0 version, and a server behind ProxySQL unless ProxySQL's `mysql-select_version_forwarding` setting sends `SELECT VERSION()` to the server. No setting relaxes the check.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:mysql|mariadb|sqlite)/config[''"]'
---

# MySQL, MariaDB and SQLite contracts list the capabilities they require

These changes apply to a project on `@prisma/orm-mysql`, `@prisma/orm-mariadb` or `@prisma/orm-sqlite`. Do them in the order below.

## `other-sql-contract-lists-required-capabilities`

A capability is a fact that a database version or a connection provides, and that a contract requires. Its key names who provides it: `db.` for the database, such as `db.jsonAgg`, and `conn.` for the connection, such as `conn.interactiveTransactions`. A contract's capabilities used to come from the adapter. Now the contract lists every capability it requires, where it is written, and nothing is added to the list.

Each package exports, from `/contract-builder` and from `/config`, the list of its oldest supported version and the list of its driver's connection:

| Package | Version list | Driver list |
| --- | --- | --- |
| `@prisma/orm-mysql` | `mysql8_4` | `mysqlDriver` |
| `@prisma/orm-mariadb` | `mariadb10_11` | `mariadbDriver` |
| `@prisma/orm-sqlite` | `sqlite3_38` | `sqliteDriver` |

Spread both. A list that leaves out the driver's list does not require `conn.interactiveTransactions`, so the callback passed to `transaction()` is a type error.

A contract written in TypeScript lists them in `defineContract`. Before:

```ts
import { defineContract } from '@prisma/orm-mysql/contract-builder';

export const contract = defineContract({}, ({ field, model, type }) => ({
  // ...
}));
```

After:

```ts
import { defineContract, mysql8_4, mysqlDriver } from '@prisma/orm-mysql/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...mysql8_4, ...mysqlDriver] },
  ({ field, model, type }) => ({
    // ...
  }),
);
```

A Prisma schema lists them in the config. Its `contract` becomes an entry with the path. Before:

```ts
import { defineConfig as ormConfig } from '@prisma/orm-mysql/config';

ormConfig({
  contract: './prisma/contract.prisma',
  // ...
});
```

After:

```ts
import { mysql8_4, mysqlDriver, defineConfig as ormConfig } from '@prisma/orm-mysql/config';

ormConfig({
  contract: {
    path: './prisma/contract.prisma',
    requiredCapabilities: [...mysql8_4, ...mysqlDriver],
  },
  // ...
});
```

A `contract` that names a `.ts` file stays a string; its list is in `defineContract`. For MariaDB and SQLite, use their package and lists.

A contract without the list fails to type-check at the line to change. A JavaScript config, or one that gets past the types, is refused when it is loaded, with the line to write.

Then run `prisma contract emit`. The emitted `contract.json` lists exactly the keys written, sorted, and its profile hash changes, so sign each database again with `prisma db sign`. The storage hash does not change, and migrations already written need no change.

## `other-sql-hand-built-config-lists-capabilities`

A config that does not use the database's `defineConfig`, and builds the contract source with `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider`, passes the list in its options:

```ts
prismaContract('./prisma/contract.prisma', {
  // ...the options the config already passes
  requiredCapabilities: [...mysql8_4, ...mysqlDriver],
});
```

Without it, the contract now requires nothing. A PostgreSQL config that does this already follows the PostgreSQL instructions; leave it as it is.

## `other-sql-adapter-capability-exports-removed`

The adapters provide no capabilities any more, so `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed. Code that spread one into a list spreads the version list and the driver list from the table above instead.

## `other-sql-capability-keys-removed`

The lists no longer hold `db.limit`, `db.orderBy`, `db.foreignKeys` or `db.enums`. Remove them from any list written by hand, such as one that filters a key out or names keys one by one. Leave `contract.json` and migration snapshots to `prisma contract emit`.

## `other-sql-oldest-supported-version-enforced`

`prisma db sign` and `prisma db verify` now read the database's version and refuse a database older than the oldest supported version, as they do on PostgreSQL. `prisma db migrate`, `db update` and `db init` refuse it before they change anything. The oldest supported versions are MySQL 8.4, MariaDB 10.11 and SQLite 3.38. The refusal reads:

```text
This release of Prisma requires MySQL 8.4 or later. This database runs MySQL 8.0.36. Upgrade the database to MySQL 8.4 or later.
```

These setups worked before without a check and are now refused:

- MySQL 8.0, and MariaDB before 10.11.
- Aurora MySQL 3, TiDB, Vitess and PlanetScale, which report a MySQL 8.0 version.
- A server behind ProxySQL, which answers `SELECT VERSION()` itself. Turn on ProxySQL's `mysql-select_version_forwarding` setting so the server answers it.

No setting relaxes the check. Upgrade the database, or stay on the previous Prisma release.

SQLite's version is that of the SQLite library in the process that runs the command, which for Node is the SQLite bundled with Node. Every Node release Prisma supports bundles SQLite 3.38 or later; a Node built against an older system SQLite is refused.
