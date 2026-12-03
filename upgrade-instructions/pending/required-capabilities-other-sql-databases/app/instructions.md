---
changes:
  - id: other-sql-oldest-supported-version-enforced
    summary: |
      `prisma db sign`, `db verify`, `db migrate`, `db update` and `db init` now refuse a database older than the oldest version Prisma supports: MySQL 8.4, MariaDB 10.11, SQLite 3.38. Every MySQL 8.0 to 8.3 server is refused, and so is a MySQL-compatible server that reports a MySQL 8.0 version, such as Aurora MySQL 3 or TiDB, and a server behind ProxySQL when ProxySQL answers `SELECT VERSION()` itself. No Prisma setting relaxes the check. Check every database's version before any other change; on an older database, stay on the release you are on.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:mysql|mariadb|sqlite)/config[''"]'
  - id: other-sql-contract-lists-required-capabilities
    summary: |
      A MySQL, MariaDB or SQLite contract now lists every capability it requires, in its own source (`defineContract`, or the config's contract entry for a Prisma schema), and the list is required. A TypeScript contract writes it in `defineContract`: `defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }, ...)`. A Prisma schema's config entry becomes `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...mysql8_4, ...mysqlDriver] }`. MariaDB's lists are `mariadb10_11` and `mariadbDriver`, SQLite's `sqlite3_38` and `sqliteDriver`; import them beside `defineContract` or `defineConfig`. A contract without the list is a type error, and is refused when the config is loaded. Then run `prisma contract emit`, commit what it writes, and sign each existing database with `prisma db sign --no-advance-ref` once the new code is deployed against it.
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
      MySQL, MariaDB and SQLite contracts no longer list `db.limit`, `db.orderBy`, `db.foreignKeys` or `db.enums`. Nothing read them as capabilities. Remove them from any list written by hand in TypeScript. Never edit `contract.json` by hand: `prisma contract emit` removes them from it. The client's `db.enums` accessor is unrelated and unchanged.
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
- **SQLite:** Prisma's SQLite driver uses Node's built-in `node:sqlite`, so the version is that of the SQLite library in the Node process that runs the command or the application, usually the SQLite bundled with Node. Run `node -p process.versions.sqlite` with the Node of each environment: development, CI and production can run different Node builds. A Node built to use the system's SQLite reports that library's version.

If you cannot read the version of a database, such as production, ask the user for it, and stop until you know it.

These setups worked before without a check and are now refused. Each has a remedy:

| Setup | What it reports | Remedy |
| --- | --- | --- |
| MySQL 8.0, 8.1, 8.2 or 8.3 | Its own version | Upgrade to MySQL 8.4. |
| MariaDB before 10.11 | Its own version | Upgrade to MariaDB 10.11. |
| Aurora MySQL 3 | A MySQL 8.0 version | Move to Aurora MySQL 8.4, which reports 8.4 and is accepted. |
| TiDB | `8.0.11-TiDB-…` by default | Set TiDB's `server-version` setting to report 8.4 or later. |
| Vitess before 23 | The version its `mysql_server_version` setting names, older than 8.4 by default | Set `mysql_server_version` to the MySQL version of the servers behind it, 8.4 or later, or move to Vitess 23, whose default is 8.4. |
| A server behind ProxySQL | The server's version by default; otherwise ProxySQL's own `mysql-server_version` (see below) | Set `mysql-select_version_forwarding` back to its default, 3, which always forwards the statement to the server. |

ProxySQL answers `SELECT VERSION()` itself when `mysql-select_version_forwarding` is 0. When it is 2, ProxySQL forwards the statement when it can and answers itself when it cannot.

Run `SELECT VERSION();` to see what a server reports. No Prisma setting relaxes the check.

Changing a server's setting, such as TiDB's `server-version` or Vitess's `mysql_server_version`, is the user's decision: ask them before you change one. A server made to report 8.4 is then trusted to provide everything in `mysql8_4`. If it lacks one of those features, leave that key out of the contract's list (see the filter example under `other-sql-contract-lists-required-capabilities`). The keys in `mysql8_4`, and what each lets Prisma do:

- `db.defaultInInsert`: write `DEFAULT` as a value in a multi-row insert. Without it the ORM splits such an insert into one insert per set of columns.
- `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`: together, load an include with one query that aggregates the related rows into JSON. Without any one of them, the ORM loads includes with one query per relation.

If any database is older and the remedy cannot be applied now, do not make the changes below: stay on the release you are on until the database is upgraded. If the Prisma packages were already bumped to this release, revert the bump, and stop. On the release you are on, the application keeps working against that database as before. On this release, every Prisma command that reads or changes that database (`db sign`, `db verify`, `db migrate`, `db update`, `db init`) refuses it.

## `other-sql-contract-lists-required-capabilities`

A capability is a fact that a database version or a connection provides, and that a contract requires. Its key names who provides it: `db.` for the database, such as `db.jsonAgg`, and `conn.` for the connection, such as `conn.interactiveTransactions`. A contract's capabilities used to come from the adapter. Now the contract lists every capability it requires in its own source, `defineContract` for a TypeScript contract and the config's contract entry for a Prisma schema, and nothing is added to the list.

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

To stop requiring a capability, for example one a MySQL-compatible server lacks, filter it out of the list. For example, `db.defaultInInsert` lets the ORM write `DEFAULT` as a value in a multi-row insert. A project on a MySQL-compatible server that rejects that syntax leaves it out, and the ORM then splits such an insert into one insert per set of columns:

```ts
requiredCapabilities: [...mysql8_4.filter((capability) => capability !== 'db.defaultInInsert'), ...mysqlDriver],
```

A TypeScript contract or config without the list fails to type-check, and the error points at the `defineContract` call or the `contract` entry. A JavaScript config, or one that gets past the types, is refused when it is loaded, with `CONTRACT.ARGUMENT_INVALID` and a message that shows the list to add and its import. An empty list is refused the same way.

### Emit, commit and sign

1. Run `prisma contract emit`. The emitted `contract.json` and `contract.d.ts` now list exactly the keys written, sorted. Commit them. The tables and columns the contract describes do not change, so no migration is needed.
2. Check emit's output for migration snapshots. A migration snapshot is the copy of a contract that the migration history keeps, under `migrations/snapshots/<hash>/` (`contract.json` and `contract.d.ts`).
   - If emit names a snapshot it rewrote: that is the snapshot of the current contract, now with the new list and profile hash (the hash of the contract's capability list). Commit those files.
   - If emit warns `MIGRATION.CONTRACT_SNAPSHOT_PROFILE_NOT_UPDATED`: it could not rewrite that snapshot. Restore the snapshot from version control, as the warning's next step says, and run emit again. If the warning still appears, tell the user.
   - Run emit with the CLI: the Vite plugin's emit does not rewrite snapshots.
   - Leave every other snapshot as it is: emit does not change them, and no command needs them changed.
3. Deploy the new code to each environment.
4. Sign each database that existed before that deploy, once.

A database's signature records which contract it was last checked against, and the client and `prisma db verify` compare it with the contract the code carries. Either order of deploying and signing works. Signing after the deploy is the quieter one: a database signed before it makes the old code, while it still runs, log one `CONTRACT.SIGNATURE_MISMATCH` warning per client given a `log` option. Queries still run either way.

```sh
prisma db sign --no-advance-ref
```

`db sign` checks the database's version and schema against the emitted contract, then records the new list in the database's signature. It changes none of the application's tables. `--no-advance-ref` stops it from updating `migrations/<space>/refs/db.json`, a file in the project that records the contract the database was last moved to, so it writes nothing into the checkout it runs from. A development database is no different here.

A database's change policy says which commands may change it. Run `db sign` without `--force` first. If it refuses with "This database's change policy permits only migrations", which is usual for production, run:

```sh
prisma db sign --no-advance-ref --force
```

`--force` overrides only that refusal; `db sign` still checks the schema and leaves the policy as it was.

Which databases need `db sign`:

- **A database that existed before the deploy:** sign it once, by hand or as a one-off job, after the new code is live. `prisma db migrate` signs for the new list only when it applies a migration; with nothing to apply, it leaves the old list in the signature. So a deploy that runs `db migrate` on start still needs this one `db sign`. Do not add `db sign` to the start script: it would run while old instances still serve, and `--force` would override production's change policy on every start.
- **A database that `db migrate` creates or migrates after the deploy:** `db migrate` signs it. For MySQL and MariaDB, creating means creating its tables in an empty database; for SQLite, a new database file.
- **An empty database:** never sign it. `db sign` checks the contract against the empty schema, which does not match.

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

Without it, the contract now requires nothing. Loading the config accepts it, and each feature that needs a capability, such as `transaction()`, is refused when it is used. Then emit, commit and sign as above.

A PostgreSQL config that does this is covered by the change `postgres-config-without-define-config-passes-capabilities` in the 8.0.0-rc.25 to 8.0.0-rc.26 upgrade instructions; leave it as it is.

## `other-sql-adapter-capability-exports-removed`

The adapters provide no capabilities any more, so `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed. Code that spread one into a list spreads the version list and the driver list from the table above instead.

Extension packs never added capabilities to a MySQL, MariaDB or SQLite contract, and they declare none now, so a project that uses extensions changes nothing for them.

## `other-sql-capability-keys-removed`

The lists no longer hold `db.limit`, `db.orderBy`, `db.foreignKeys` or `db.enums`. Nothing read them as capabilities. Remove them from any list written by hand, such as one that filters a key out or names keys one by one. `prisma contract emit` removes them from `contract.json`.

The client's `db.enums` accessor, which reads the contract's enum types and their members, is a different thing from the key `db.enums` and is unchanged.
