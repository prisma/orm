---
changes:
  - id: other-sql-oldest-supported-version-enforced
    summary: |
      `prisma db sign`, `db verify`, `db migrate`, `db update` and `db init` now refuse a database older than the oldest version Prisma supports: MySQL 8.4, MariaDB 10.11, SQLite 3.38. Every MySQL 8.0 to 8.3 server is refused, and so is a MySQL-compatible server that reports a MySQL 8.0 version, such as Aurora MySQL 3 or TiDB, and a server behind ProxySQL when ProxySQL answers `SELECT VERSION()` itself. No setting relaxes the check. Check the database's version before any other change; on an older database, stay on 8.0.0-rc.28.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:mysql|mariadb|sqlite)/config[''"]'
  - id: other-sql-contract-lists-required-capabilities
    summary: |
      A MySQL, MariaDB or SQLite contract now lists every capability it requires, where the contract is written, and the list is required. A TypeScript contract writes it in `defineContract`: `defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }, ...)`. A Prisma schema's config entry becomes `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...mysql8_4, ...mysqlDriver] }`. MariaDB's lists are `mariadb10_11` and `mariadbDriver`, SQLite's `sqlite3_38` and `sqliteDriver`; import them beside `defineContract` or `defineConfig`. A contract without the list is a type error, and is refused when the config is loaded. Then run `prisma contract emit`, commit what it writes, and sign each existing database with `prisma db sign --no-advance-ref` once the new code is deployed against it.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:mysql|mariadb|sqlite)/(?:config|contract-builder)[''"]'
  - id: other-sql-hand-built-config-lists-capabilities
    summary: |
      A config that builds a MySQL, MariaDB or SQLite contract source with `prismaContract(path, options)` from `@prisma/orm-family-sql/contract-psl/provider`, rather than through the database's `defineConfig`, passes `requiredCapabilities` in its options, imported from the database's `/config`. Without it the contract requires nothing: nothing adds the adapter's list any more.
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
---

# MySQL, MariaDB and SQLite contracts list the capabilities they require

These changes apply to a project on `@prisma/orm-mysql`, `@prisma/orm-mariadb` or `@prisma/orm-sqlite`. Do them in the order below. Start with the database's version: on a database older than the oldest supported version, make none of the other changes.

## `other-sql-oldest-supported-version-enforced`

This release reads the database's version and refuses a database older than the oldest version Prisma supports:

| Database | Oldest supported version |
| --- | --- |
| MySQL | 8.4 |
| MariaDB | 10.11 |
| SQLite | 3.38 |

`prisma db sign` and `prisma db verify` refuse such a database, and `prisma db migrate`, `db update` and `db init` refuse it before they change anything. The refusal reads:

```text
This release of Prisma requires MySQL 8.4 or later. This database runs MySQL 8.0.36. Upgrade the database to MySQL 8.4 or later.
```

Before any other change, check the version of every database the project uses: development, test and production.

- **MySQL and MariaDB:** run `SELECT VERSION();` against the database, for example in the `mysql` client. The leading numbers are the version Prisma reads: `8.4.3-log` is 8.4.3, and `10.11.6-MariaDB` is 10.11.6.
- **SQLite:** the version is that of the SQLite library in the process that runs the command, which for Node is usually the SQLite bundled with Node. Run `node -p process.versions.sqlite` with the Node the project uses. A Node built to use the system's SQLite reports that library's version.

These setups worked before without a check and are now refused:

- MySQL 8.0, 8.1, 8.2 and 8.3, and MariaDB before 10.11.
- A MySQL-compatible server that reports a MySQL version older than 8.4. Aurora MySQL 3 reports 8.0, and TiDB reports `8.0.11-TiDB-…` unless its `server-version` setting is changed. Vitess reports the version its `mysql_server_version` setting names, older than 8.4 by default before Vitess 23. Run `SELECT VERSION();` to see what a server reports.
- A server behind ProxySQL when ProxySQL answers `SELECT VERSION()` itself, which it does when its `mysql-select_version_forwarding` setting is 0. By default ProxySQL forwards the statement to the server.

No setting relaxes the check. If any database is older, do not make the changes below: stay on 8.0.0-rc.28 until the database is upgraded. On this release, every Prisma command that reads or changes that database (`db sign`, `db verify`, `db migrate`, `db update`, `db init`) would refuse it, so the project could not sign the database again after emitting.

## `other-sql-contract-lists-required-capabilities`

A capability is a fact that a database version or a connection provides, and that a contract requires. Its key names who provides it: `db.` for the database, such as `db.jsonAgg`, and `conn.` for the connection, such as `conn.interactiveTransactions`. A contract's capabilities used to come from the adapter. Now the contract lists every capability it requires, where it is written, and nothing is added to the list.

Each package exports, from `/contract-builder` and from `/config`, the list of its oldest supported version and the list of its driver's connection:

| Package | Version list | Driver list |
| --- | --- | --- |
| `@prisma/orm-mysql` | `mysql8_4` | `mysqlDriver` |
| `@prisma/orm-mariadb` | `mariadb10_11` | `mariadbDriver` |
| `@prisma/orm-sqlite` | `sqlite3_38` | `sqliteDriver` |

Spread both. A list that leaves out the driver's list does not require `conn.interactiveTransactions`, so the callback passed to `transaction()` is a type error. The examples below use MySQL; for MariaDB and SQLite, import from their package and spread their lists from the table.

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

A Prisma schema lists them in `prisma.config.ts`. Its `contract` becomes an entry with the path. Before:

```ts
import { definePrismaConfig } from 'prisma/config';
import { defineConfig as ormConfig } from '@prisma/orm-mysql/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './prisma/contract.prisma',
    // ...
  }),
});
```

After:

```ts
import { definePrismaConfig } from 'prisma/config';
import { mysql8_4, mysqlDriver, defineConfig as ormConfig } from '@prisma/orm-mysql/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: {
      path: './prisma/contract.prisma',
      requiredCapabilities: [...mysql8_4, ...mysqlDriver],
    },
    // ...
  }),
});
```

A `contract` that names a `.ts` file stays a string; its list is in `defineContract`.

To stop requiring a capability, filter it out of the list:

```ts
requiredCapabilities: [...mysql8_4.filter((capability) => capability !== 'db.defaultInInsert'), ...mysqlDriver],
```

A TypeScript contract or config without the list fails to type-check, and the error points at the `defineContract` call or the `contract` entry. A JavaScript config, or one that gets past the types, is refused when it is loaded, with `CONTRACT.ARGUMENT_INVALID` and a message that shows the list to add and its import. An empty list is refused the same way.

### Emit, commit and sign

1. Run `prisma contract emit`. The emitted `contract.json` and `contract.d.ts` now list exactly the keys written, sorted. Commit them. If the project has a migration snapshot of the current contract, under `migrations/snapshots/<hash>/`, emit rewrites its list and its profile hash (the hash of the contract's capability list, which a database's signature records) and reports the snapshot it rewrote; commit those files too. Leave every other snapshot as it is: emit does not change them, and no command needs them changed. The tables and columns the contract describes do not change, so no migration is needed.
2. Deploy the new code to each environment, then sign each database that existed before that deploy, development and test databases included:

   ```sh
   prisma db sign --no-advance-ref
   ```

   `db sign` checks the database's version and schema against the emitted contract, then records the new list in the database's signature. It changes no table. `--no-advance-ref` keeps it from writing files into the checkout it runs from. A database whose change policy permits only migrations, usually production, refuses `db sign`; for it, add `--force`, which overrides only that refusal and still checks the schema.

A database created after the deploy needs no `db sign`: `prisma db migrate` creates and signs it. Do not run `db sign` on an empty database; it checks the contract against the empty schema, which does not match.

Until a database is signed again, `prisma db verify` fails on it with `CONTRACT.SIGNATURE_MISMATCH`, and a client given a `log` option logs one `CONTRACT.SIGNATURE_MISMATCH` warning. Queries still run.

## `other-sql-hand-built-config-lists-capabilities`

A config that does not use the database's `defineConfig`, and builds the contract source with `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider`, passes the list in its options. Import the lists from the database's `/config`, such as `@prisma/orm-mysql/config`; add that package to the project's dependencies if it is not there yet.

```ts
import { mysql8_4, mysqlDriver } from '@prisma/orm-mysql/config';

prismaContract('./prisma/contract.prisma', {
  // ...the options the config already passes
  requiredCapabilities: [...mysql8_4, ...mysqlDriver],
});
```

Without it, the contract now requires nothing, and nothing refuses it: every feature that needs a capability, such as `transaction()`, is refused. Then emit, commit and sign as above.

A PostgreSQL config that does this is covered by the change `postgres-config-without-define-config-passes-capabilities` in the 8.0.0-rc.25 to 8.0.0-rc.26 upgrade instructions; leave it as it is.

## `other-sql-adapter-capability-exports-removed`

The adapters provide no capabilities any more, so `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed. Code that spread one into a list spreads the version list and the driver list from the table above instead.

Extension packs never added capabilities to a MySQL, MariaDB or SQLite contract, and they declare none now, so a project that uses extensions changes nothing for them.

## `other-sql-capability-keys-removed`

The lists no longer hold `db.limit`, `db.orderBy`, `db.foreignKeys` or `db.enums`. Nothing read them as capabilities. Remove them from any list written by hand, such as one that filters a key out or names keys one by one. `prisma contract emit` removes them from `contract.json`.

The client's `db.enums` accessor, which reads the contract's enum types and their members, is a different thing from the key `db.enums` and is unchanged.
