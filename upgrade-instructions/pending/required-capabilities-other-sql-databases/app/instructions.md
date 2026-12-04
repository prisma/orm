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
      A MySQL, MariaDB or SQLite contract now lists every capability it requires, in its own source (`defineContract`, or the config's contract entry for a Prisma schema), and the list is required. A TypeScript contract writes it in `defineContract`: `defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }, ...)`. A Prisma schema's config entry becomes `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...mysql8_4, ...mysqlDriver] }`. MariaDB's lists are `mariadb10_11` and `mariadbDriver`, SQLite's `sqlite3_38` and `sqliteDriver`; import them beside `defineContract` or `defineConfig`. A contract without the list is a type error, and is refused when the config is loaded. Then run `prisma contract emit`, commit what it writes, and once the new code is live, each database that existed before is signed again with `prisma db sign --no-advance-ref`, usually by the user.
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

These changes apply to a project on `@prisma/orm-mysql`, `@prisma/orm-mariadb` or `@prisma/orm-sqlite`. Work through the four steps below in order. Step 1 can end the upgrade: on a database older than the oldest supported version, make none of the other changes.

## What the terms mean

A **capability** is a feature that a database version or a connection provides, and that a contract requires. Its key names who provides it: `db.` for the database, such as `db.jsonAgg`, and `conn.` for the connection, such as `conn.interactiveTransactions`. A contract's capabilities used to come from the adapter. Now the contract lists every capability it requires in its own source, and nothing is added to the list.

Each package exports two **lists** of keys, from `/contract-builder` and from `/config`: what its oldest supported database version provides, and what its driver's connection provides.

| Package | Version list | Its keys | Driver list | Its keys |
| --- | --- | --- | --- | --- |
| `@prisma/orm-mysql` | `mysql8_4` | `db.defaultInInsert`, `db.jsonAgg`, `db.jsonAggWithoutTruncation`, `db.outerReferencesInDerivedTables` | `mysqlDriver` | `conn.interactiveTransactions` |
| `@prisma/orm-mariadb` | `mariadb10_11` | `db.defaultInInsert`, `db.jsonAgg` | `mariadbDriver` | `conn.interactiveTransactions` |
| `@prisma/orm-sqlite` | `sqlite3_38` | `db.insertOnConflictSkip`, `db.insertOnConflictTarget`, `db.insertOnConflictWithoutTarget`, `db.jsonAgg`, `db.jsonAggWithoutTruncation`, `db.outerReferencesInDerivedTables`, `db.returning` | `sqliteDriver` | `conn.interactiveTransactions` |

Each package's version list and driver list together hold exactly the keys its adapter used to add to every contract, minus four that are removed: `db.enums`, `db.foreignKeys`, `db.limit` and `db.orderBy` (see step 2). So a contract that spreads both lists makes the ORM write queries as before.

What the keys let Prisma do:

- `db.defaultInInsert`: write `DEFAULT` as a value in a multi-row insert. Without it the ORM splits such an insert into one insert per set of columns.
- `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`: together, they let the ORM load an include with one query that aggregates the related rows into JSON.
  - `db.jsonAggWithoutTruncation` means an aggregated JSON array too large for the server fails with an error, instead of being cut short with only a warning.
  - Without any one of the three, the ORM loads includes with one query per relation. A prepared read with includes (`prepared.all()`, `prepared.first()` or `prepared.firstOrThrow()`) is then refused with `ORM.CAPABILITY_MISSING`, because a prepared read is one statement.
  - MariaDB cuts an oversized JSON array short, at its `group_concat_max_len` setting, so its list leaves out `db.jsonAggWithoutTruncation`. On MariaDB, before this change and after it, includes load one query per relation and every prepared read with includes is refused.
- `db.returning`: read back the rows an insert, update or delete wrote.
- `db.insertOnConflictSkip`, `db.insertOnConflictTarget` and `db.insertOnConflictWithoutTarget`: inserts that skip rows colliding with a unique key, and upserts. Only SQLite's list has them.

  | Call | Keys it needs |
  | --- | --- |
  | `createAll`, `createAndCount` or a nested relation `create`, with `onConflict: 'skip'` and `conflictOn` | `db.insertOnConflictSkip` and `db.insertOnConflictTarget` |
  | The same, with `onConflict: 'skip'` and no `conflictOn` | `db.insertOnConflictSkip` and `db.insertOnConflictWithoutTarget` |
  | `upsert()`, or a nested `create` with `onConflict: 'connect'` | `db.insertOnConflictTarget` to name its conflict columns; without it, the call is refused when the values it creates could collide on another unique key |
- `conn.interactiveTransactions`: the callback form of `transaction()`. Step 2 says why to list it, though these clients do not check it yet.

A database's **change policy** says which commands may change it. It is declared in the project, in the `policies` field of a ref file (`prisma ref policy set` writes it), and the database records the one in force; production databases usually permit only migrations. A **ref** is a file under `migrations/app/refs/` that names the contract an environment is at; the `db` ref, `db.json`, records the one the database was last moved to, and `prisma migration plan` starts from it by default.

A database's **signature** is a row Prisma keeps in the database. It records which contract the database was last checked against, including the profile hash, the hash of the contract's capability list. The client and `prisma db verify` compare it with the contract the code carries. Changing the list changes the profile hash, so each database that existed before must be signed again (step 4).

## Step 1: check every database's version

### `other-sql-oldest-supported-version-enforced`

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

Check the version of every database the project uses: development, test and production. A test database's version is often pinned in CI or `docker-compose.yml`, as an image such as `mysql:8.0`: read it there, and change it there to upgrade.

- **MySQL and MariaDB:** run `SELECT VERSION();` over the same connection Prisma uses: the host, port and user of the connection string in the config or the environment. If that connection goes through a proxy such as ProxySQL, run it through the proxy, not against the server behind it: Prisma reads the answer the proxy gives. The leading numbers are the version Prisma reads: `8.4.3-log` is 8.4.3, and `10.11.6-MariaDB` is 10.11.6.
- **SQLite:** Prisma's SQLite driver uses Node's built-in `node:sqlite`, so the version is that of the SQLite library in the Node process that runs the command or the application. Run `node -p process.versions.sqlite` with the Node of each environment: development, CI and production can run different Node builds.

If you cannot reach a database, such as production, ask the user for its version, and stop until you know it.

These setups worked before without a check and are now refused. Each has a remedy:

| Setup | What it reports | Remedy |
| --- | --- | --- |
| MySQL 8.0, 8.1, 8.2 or 8.3 | Its own version | Upgrade to MySQL 8.4. |
| MariaDB before 10.11 | Its own version | Upgrade to MariaDB 10.11. |
| Aurora MySQL 3 | A MySQL 8.0 version | Move to Aurora MySQL 8.4, which reports 8.4. |
| TiDB | `8.0.11-TiDB-…` by default | Set TiDB's `server-version` setting to report 8.4 or later. |
| Vitess before 23 | The version its `mysql_server_version` setting names, older than 8.4 by default | Set `mysql_server_version` to the MySQL version of the servers behind it, 8.4 or later, or move to Vitess 23, whose default is 8.4. |
| A server behind ProxySQL, with `mysql-select_version_forwarding` set to 0, or to 2 when ProxySQL cannot forward the statement | ProxySQL's own `mysql-server_version` setting (see below) | Set `mysql-select_version_forwarding` to 1 or 3, so the server's own version is reported. |
| A Node whose SQLite is older than 3.38, such as one built against an old system SQLite | That SQLite library's version | Use a newer Node, or a build that bundles its own SQLite, such as the official Node binaries. |

ProxySQL's `mysql-select_version_forwarding` decides who answers `SELECT VERSION()`:

- 0: ProxySQL always answers itself, with its `mysql-server_version` setting (8.0.11 by default from ProxySQL 2.6, 5.5.30 before). Prisma refuses that version.
- 1: ProxySQL always forwards the statement to the server.
- 2: ProxySQL forwards it when it can, and otherwise answers itself.
- 3, the default: like 2, except that when ProxySQL cannot forward it the usual way, it still sends it to a server instead of answering itself. A server always answers, so its own version is reported.

No Prisma setting relaxes the check.

Changing a server's setting, such as TiDB's `server-version` or ProxySQL's forwarding, is the user's decision: ask them before you change one. A server made to report 8.4 is trusted to provide every key of `mysql8_4`. Prisma does not test the features themselves. Step 2 says what to do when such a server lacks one.

If any database is older and the remedy cannot be applied now, stay on the version the project is on now: the version of its `@prisma/orm-*` packages before this upgrade, which `package.json` shows. Do not make the changes below. If the Prisma packages were already bumped to this release, revert the bump, and stop. Reverting the bump also drops every other change in this release, not only this one. On the earlier release the application keeps working against that database as before. On this release, every Prisma command that reads or changes that database refuses it.

## Step 2: change the code

### `other-sql-contract-lists-required-capabilities`

The contract lists its capabilities in its own source: `defineContract` for a TypeScript contract, and the config's contract entry for a Prisma schema. Spread the version list and the driver list. With the driver list, the contract requires `conn.interactiveTransactions`, which states that the application uses the callback form of `transaction()`. The MySQL, MariaDB and SQLite clients do not check it yet, but PostgreSQL's already refuses the callback without it, and these databases are expected to follow. The examples use MySQL; for MariaDB and SQLite, import from their package and spread their lists from the table above.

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

A TypeScript contract or config without the list fails to type-check, and the error points at the `defineContract` call or the `contract` entry. A JavaScript config, or one that gets past the types, is refused when it is loaded, with `CONTRACT.ARGUMENT_INVALID` and a message that shows the list to add and its import. An empty list is refused the same way.

**A server that lacks a feature.** A MySQL-compatible server made to report 8.4 may still lack a feature of `mysql8_4`. This applies to:

- TiDB with its `server-version` setting raised;
- ProxySQL answering `SELECT VERSION()` itself, with the `mysql-server_version` it was set to (forwarding set to 0, or to 2 when it cannot forward). When it forwards, it reports the real server's version, so this does not arise.

To find out, ask the user, or check the server's own documentation for each key's feature:

- `db.defaultInInsert`: multi-row `INSERT` with `DEFAULT` values;
- `db.jsonAgg`: `JSON_ARRAYAGG`;
- `db.outerReferencesInDerivedTables`: outer references in derived tables;
- `db.jsonAggWithoutTruncation`: an error rather than a cut-short result when a `JSON_ARRAYAGG` result is too large.

Leave out each key the server lacks, so the ORM does not use its feature:

```ts
requiredCapabilities: [...mysql8_4.filter((capability) => capability !== 'db.defaultInInsert'), ...mysqlDriver],
```

What leaving out each key costs: without `db.defaultInInsert` the ORM splits a multi-row insert by its columns. Without any one of `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`, includes load with one query per relation, and a prepared read with includes is refused with `ORM.CAPABILITY_MISSING`.

The filter changes only what the application's own contract requires. An extension can ship its own contract, for its own tables and migrations in the application's database; that contract and its tables are the extension's contract space. Its contract has its own list, which you can read in `requiredCapabilities` in the extension's `contract.json`, in its package under `node_modules`.

**Extensions built for an earlier release.** An extension emitted by an earlier release lists keys this release removed, such as `db.limit`. The migration commands refuse the database, and `db sign` signs the other spaces but not the extension's. Both say its contract "requires unrecognized database capabilities" and naming its space. An application cannot edit an extension's list. Upgrade every Prisma extension the project uses to a release built for this one: its `package.json` declares a peer dependency on `@prisma/orm-*` packages, and that range must include this release. If no such release exists yet, tell the user, and stay on the version the project is on now.

`db sign` and the migration commands check every space's list against the database's version. A server that reports 8.4 passes that check for every key of `mysql8_4`, even one whose feature it lacks. So an extension whose list requires such a key is not refused, and its own queries can still use the feature and fail with the database's error. If an extension's list requires a key you filtered out, tell the user; the fix is in the extension.

### `other-sql-hand-built-config-lists-capabilities`

A config that does not use the database's `defineConfig`, and builds the contract source with `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider`, passes the list in its options. Import the lists from the database's `/config`, such as `@prisma/orm-mysql/config`; add that package to the project's dependencies if it is not there yet.

```ts
import { mysql8_4, mysqlDriver } from '@prisma/orm-mysql/config';

prismaContract('./prisma/contract.prisma', {
  // ...the options the config already passes
  requiredCapabilities: [...mysql8_4, ...mysqlDriver],
});
```

Without it, the contract now requires nothing. Loading the config accepts it, and each feature the ORM checks a capability for is refused or done another way when it is used. On MySQL, for example, includes load with one query per relation, and a prepared read with includes is refused.

A PostgreSQL config that does this is covered by the change `postgres-config-without-define-config-passes-capabilities` in the 8.0.0-rc.25 to 8.0.0-rc.26 upgrade instructions; leave it as it is.

### `other-sql-adapter-capability-exports-removed`

The adapters provide no capabilities any more, so `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed. Code that spread one into a list spreads the version list and the driver list instead.

Extension packs never added capabilities to a MySQL, MariaDB or SQLite contract, and they add none now.

### `other-sql-capability-keys-removed`

The lists no longer hold `db.limit`, `db.orderBy`, `db.foreignKeys` or `db.enums`. Nothing read them as capabilities. Remove them from any list written by hand, such as one that filters a key out or names keys one by one. Never edit `contract.json` by hand: step 3 removes them from it.

The client's `db.enums` accessor, which reads the contract's enum types and their members, is a different thing from the key `db.enums` and is unchanged.

## Step 3: emit and commit

1. Run `prisma contract emit` with the CLI, not through the Vite plugin. Only the CLI's emit rewrites the migration snapshot of the current contract, which item 3 below checks.
2. Commit the emitted `contract.json` and `contract.d.ts`. They now list exactly the keys written, sorted. The tables and columns the contract describes do not change, so no migration is needed.
3. Check emit's output for migration snapshots. A migration snapshot is the copy of a contract that the migration history keeps, under `migrations/snapshots/<hash>/` (`contract.json` and `contract.d.ts`). That folder sits beside `migrations/app/`, not inside it.
   - If emit names a snapshot it rewrote: that is the snapshot of the current contract, now with the new list and profile hash. Commit those files.
   - If emit warns `MIGRATION.CONTRACT_SNAPSHOT_PROFILE_NOT_UPDATED`: it could not rewrite that snapshot, usually because the file was edited or damaged. Restore the snapshot from version control, as the warning's next step says, so emit can read it, and run emit again. This matters for commands given a ref, such as `db migrate --to <ref>`: they read the contract from the snapshot, so a snapshot left with the old list signs the database with the old list. Plain `db migrate` signs with the emitted `contract.json`. If the warning still appears, tell the user.
   - Leave every other snapshot as it is: emit does not change them, and no command needs them changed.

## Step 4: deploy and sign

You usually do not deploy, and cannot reach production. So this step is a hand-off. If this deploy applies a migration to a database, that database needs nothing more. Otherwise, tell the user to run `db sign` against it once, and when.

Which databases need `db sign`:

- **A database that existed before the deploy:** sign it once, by hand or as a one-off job. `prisma db migrate` records the new list only when it applies a migration; with nothing to apply, it leaves the old one. So a deploy that runs `db migrate` on start still needs this one `db sign`, unless it applies a migration. Do not add `db sign` to the start script. Without `--force`, it fails at every start on a production database whose change policy permits only migrations. With `--force`, it overrides that policy at every start.
- **A database that `db migrate`, `db init` or `db update` creates, or that one of them applies a migration to, after the deploy:** that command signs it. For MySQL and MariaDB, creating means creating its tables in an empty database; for SQLite, a new database file. A test suite that creates a fresh database this way on each run needs no `db sign`.
- **An empty database:** never sign it. `db sign` checks the contract against the empty schema, which does not match.

Sign after the new code is live against that database. Signing before also works, but:

- The old code, while it still runs, logs one `CONTRACT.SIGNATURE_MISMATCH` warning per client. The warning goes to the console when the client has no `log` option, and to that log when it has one. A client with `verifyContractSignature: false` does not check. Queries still run either way.
- Until a database is signed again, `prisma db verify` fails on it with `CONTRACT.SIGNATURE_MISMATCH`, and the new code's clients log the same warning.

For each such database, tell the user:

1. When: after the new code is live against it.
2. Against which database: the one the config's connection names in that environment, or the one named with `--db <url>`. Run it from a checkout of the deployed commit, with its emitted `contract.json`, since `db sign` signs with the contract in the checkout. One `db sign` also signs again every extension's contract space in the same database. A space whose tables do not match its contract is not signed: `db sign` signs the others, then fails and lists that space's schema differences. Tell the user, follow the command's advice for that space, then run `db sign` again.
3. What the command does and its flags:
   - `db sign` checks the database's version and schema against the emitted contract, then records the new list in the database's signature. It changes none of the application's tables.
   - `--no-advance-ref` stops it from updating `migrations/app/refs/db.json`, the project file that records the contract the database was last moved to. Use it so the command writes nothing into the checkout it runs from, such as a deploy job's.
   - `--force` overrides only the change-policy refusal. `db sign` still checks the schema and leaves the policy as it was.
4. The command:

   ```sh
   prisma db sign --no-advance-ref
   ```

5. If it refuses with "This database's change policy permits only migrations", which is usual for production, the command with `--force`. Ask the user before running `--force` against production yourself:

   ```sh
   prisma db sign --no-advance-ref --force
   ```
