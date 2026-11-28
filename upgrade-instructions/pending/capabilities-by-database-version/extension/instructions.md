---
changes:
  - id: extension-contract-lists-required-capabilities
    summary: |
      A PostgreSQL contract now lists every capability it requires. An extension's shipped contract requires what the oldest PostgreSQL version the extension supports provides, and the driver's: `defineContract({ requiredCapabilities: [...postgres15, ...postgresDriver], ... })`, or `requiredCapabilities: postgresRequiredCapabilities([...postgres15, ...postgresDriver])` for a `prismaContract` source. Each key names who provides it: `db.` for the database, `conn.` for the connection. Then run `prisma contract emit`, after the `contract-hash-inputs` script, and sign each test database again with `prisma db sign`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-postgres/(?:config|contract-builder)[''"]'
        - '@internal/postgres/(?:config|contract-builder)[''"]'
        - '\bprisma(?:7)?Contract\s*\('
  - id: extension-descriptor-declares-no-capabilities
    summary: |
      An extension's descriptors no longer declare capability flags. Remove the `capabilities` field from the extension's pack metadata and descriptors. Emit adds a descriptor's flags to every application contract that uses the extension, and nothing provides them, so that contract would be refused.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - 'kind\s*:\s*[''"]extension[''"][\s\S]*\bcapabilities\s*:\s*\{'
  - id: extension-capability-flags-removed
    summary: |
      PostgreSQL contracts no longer list `postgres.orderBy`, `postgres.limit`, `postgres.lateral`, `postgres.jsonAgg`, `postgres.returning`, `sql.enums`, `postgres.pgvector.cosine`, `postgres.postgis.geometry` or `postgres.paradedb/bm25`. Nothing read them, and no `db.` key replaces them. Remove any code that reads or writes them.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bpostgres\.(?:orderBy|limit|lateral|jsonAgg|returning)\b'
        - 'pgvector\.cosine|postgis\.geometry|paradedb/bm25'
  - id: extension-client-goes-by-the-contract
    summary: |
      The SQL runtime no longer adds the target's, adapter's, driver's and extensions' capabilities to the contract's. `createExecutionContext` ignores its `driver` option, and Prisma 8.0 removes it. A contract stores what it requires as `requiredCapabilities`, with every flag under `db` or `conn`. A contract built by hand, as in a test, lists every capability the code uses there, and `transaction()` needs it to require `conn.interactiveTransactions`.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '\bcreateExecutionContext\s*\('
        - '\.transaction\s*\('
        - '\.capabilities\s*(?:\?\.|\.)\s*(?:sql|postgres)\b|\.capabilities\s*(?:\?\.)?\[\s*[''"](?:sql|postgres)\b'
        - '\bcapabilities[''"]?\s*:\s*\{\s*[''"]?(?:sql|postgres)[''"]?\s*:'
  - id: extension-capability-exports-moved
    summary: |
      `postgresAdapterCapabilities` is now empty, and `@prisma/orm-target-postgres/adapter/capabilities` is its new home. `POSTGRES_MIN_SERVER_VERSION`'s new home is `@prisma/orm-target-postgres/target/server-version-range`. Their old import paths keep working until Prisma 8.0 removes them. `renderLoweredSql` ignores its last argument, the capabilities, and Prisma 8.0 removes it. `PostgresDatabaseSchemaNode.pgVersion` is replaced by `serverVersionNumber`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bpostgresAdapterCapabilities\b'
        - '\bPOSTGRES_MIN_SERVER_VERSION\b'
        - '\brenderLoweredSql\s*\('
        - '\bpgVersion\b'
---

# A PostgreSQL contract lists the capabilities it requires

These changes apply to an extension for PostgreSQL. Do them in the order below.

## `extension-contract-lists-required-capabilities`

A capability is a fact that a database version or a connection provides, and that a contract requires. Each capability's key names who provides it: `db.` for the database, such as `db.returning`, and `conn.` for the connection, such as `conn.interactiveTransactions`. A contract's capabilities used to come from the adapter. Now the contract lists every capability it requires, and nothing is added to it. `@prisma/orm-postgres/contract-builder` and `@prisma/orm-postgres/config` export what each supported PostgreSQL version provides, `postgres15` to `postgres18`, and what the driver's connection provides, `postgresDriver`. Each is a list of capability keys such as `db.returning`.

An extension's shipped contract (its contract space) runs on every database its users have. So require what the oldest version the extension supports provides, usually `postgres15`. `prisma db migrate`, `prisma db update` and `prisma db init` check every contract space's contract against the database before they change it, and refuse a database that lacks what a contract requires. Today all four versions provide the same capabilities, so no supported database is refused. A contract that requires a newer version's capabilities than it needs would refuse users on older databases once a release adds a version with new features.

### 1. Write the list

A contract written in TypeScript lists them in `defineContract`, from `@prisma/orm-postgres/contract-builder`. Before:

```ts
export const contract = defineContract({ codecLookup, dataTypeLookup }, () => ({
  // ...
}));
```

After:

```ts
import { defineContract, postgres15, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres15, ...postgresDriver], codecLookup, dataTypeLookup },
  () => ({
    // ...
  }),
);
```

Without the list, the contract requires the newest PostgreSQL version's list and the driver's. Under the PostgreSQL `defineConfig`, the commands that load the contract source, such as `prisma contract emit`, warn with `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. Under the core `defineConfig` with `typescriptContract`, as extension configs usually are, nothing warns, so nothing tells you the default was used. That default is a stopgap for contracts written before the list existed, and Prisma 8.0 requires the list. It is the wrong list for an extension, which should require the oldest version it supports, so write the list.

An empty list throws:

> State the capabilities your contract requires in requiredCapabilities in defineContract. The list is empty.

A capability set, such as `{ db: { returning: true } }`, is refused as not a list:

> requiredCapabilities in defineContract is not a list. State the capabilities your contract requires as a list of capability keys.

An entry that is not a capability key is refused by name. A key starts with `db.` or `conn.`, so a key in the form a release candidate's `contract.json` used, such as `sql.returning` or your extension's old `postgres.` flag, is refused too. For example:

> requiredCapabilities in defineContract lists "returning", which is not a capability key. A key is `db.` for a capability of the database or `conn.` for one of the connection, followed by its flag, such as `db.returning`.

The config, `prisma7Schema` and `postgresRequiredCapabilities` refuse the same cases, naming where they take the list. These refusals have the code `CONTRACT.ARGUMENT_INVALID`.

A `db.` key that no PostgreSQL version provides, such as a mistyped one, is refused when the contract is read, by `prisma contract emit` among others, with `CONTRACT.VALIDATION_FAILED`:

> This contract requires a database capability this release of Prisma does not know: `db.notAThing`. Upgrade Prisma, or, if you wrote it, remove it from the contract's required capabilities.

A contract written in the Prisma schema language, whose config builds the source with `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider`, passes the source its required capabilities. The target, adapter and driver in the config no longer add any, and a config built with the core `defineConfig` gets no default. So after the next `prisma contract emit`, a source given no `requiredCapabilities` writes a contract that lists no capabilities, with no warning. The client then refuses the features that need a capability: `transaction()` is a type error and throws `ORM.CAPABILITY_MISSING`, and row locks, `distinctOn`, skip-on-conflict writes, prepared reads with includes, and writes that read back their rows through `db.returning`, such as a `create()` whose key the database generates, are refused with the same code. Includes still work, with one query per relation. A schema with a scalar list (`String[]`) or `@@check` does not emit at all. Take the capabilities from `postgresRequiredCapabilities` in `@prisma/orm-postgres/config`, which takes the same list. Before:

```ts
contract: {
  ...prismaContract('src/contract.prisma', {
    target: postgres,
    createNamespace: postgresCreateNamespace,
  }),
},
```

After:

```ts
import {
  postgres15,
  postgresDriver,
  postgresRequiredCapabilities,
} from '@prisma/orm-postgres/config';

contract: {
  ...prismaContract('src/contract.prisma', {
    requiredCapabilities: postgresRequiredCapabilities([...postgres15, ...postgresDriver]),
    target: postgres,
    createNamespace: postgresCreateNamespace,
  }),
},
```

The config is not shipped code, so add `@prisma/orm-postgres` to `devDependencies` if the extension does not list it yet, at the same exact version as its other `@prisma/orm-*` packages. `prisma7Contract` from `@prisma/orm-family-sql/contract-prisma7/provider` takes the same `requiredCapabilities` option.

A config built with the PostgreSQL `defineConfig` from `@prisma/orm-postgres/config`, such as a test application's, lists them in its contract entry. Before:

```ts
contract: './prisma/contract.prisma',
```

After:

```ts
contract: {
  path: './prisma/contract.prisma',
  requiredCapabilities: [...postgres15, ...postgresDriver],
},
```

Without it, the same default and the same warning apply.

A `.ts` contract path in that entry does not change, and the config refuses `requiredCapabilities` beside it. A Prisma 7 schema read with `prisma7Schema` takes the list in a second argument: `prisma7Schema('prisma/schema.prisma')` becomes `prisma7Schema('prisma/schema.prisma', { requiredCapabilities: [...postgres15, ...postgresDriver] })`.

### 2. Leave out what the extension does not use, if you need to

The list is exactly what the contract requires. To leave a capability out, filter it out or write the keys yourself: `[...postgres15.filter((capability) => capability !== 'db.insertOnConflictTarget'), ...postgresDriver]`. A list without `postgresDriver` does not require `conn.interactiveTransactions`, so `transaction()` is unavailable to it.

### 3. Emit the contract

The extension's stored `contract.json` and its migration snapshots store what the contract requires as `capabilities`, with `sql.` and `postgres.` keys, and each `contract.d.ts` beside them types that list. This release refuses to read such a `contract.json`, with `CONTRACT.VALIDATION_FAILED`:

> This contract was written by an earlier release of Prisma, whose list of the capabilities a contract requires this release cannot read. This release stores it as `requiredCapabilities`, with each key prefixed by who provides it, `db.` for the database or `conn.` for the connection. Run the `contract-hash-inputs` upgrade script on the project, which rewrites the emitted contract and every migration snapshot, then emit the contract again with `prisma contract emit`.

A migration snapshot a release candidate wrote is refused before that, with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because its storage hash was computed by the old hash rules. The `contract-hash-inputs` script of this release rewrites both: it renames the field, gives each key its new prefix, and drops the flags in `extension-capability-flags-removed`. Its own instructions describe how to run it on the extension package. Then run `prisma contract emit` and commit the regenerated `contract.json` and `contract.d.ts`. They store exactly the keys the list names, under `requiredCapabilities`, and gain `conn.interactiveTransactions` when the list spreads `postgresDriver`. Applications cannot load an extension whose bundled contract still has `capabilities`, so publish the rewritten files.

### 4. Sign each test database again

Run `prisma db sign --db <connection string>` against each database the extension's tests or examples keep signed. Signing now checks that the database provides every capability the contract requires of it, and refuses to sign when it does not. A database signed by an earlier release was signed without that check; signing again makes it.

Signing and the migration commands now refuse a server older than PostgreSQL 15, for example:

> This release of Prisma requires PostgreSQL 15 or later. This database runs PostgreSQL 14.10. Upgrade the database to PostgreSQL 15 or later.

Verification reports the code `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`, and the migration commands `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`. Run the extension's tests against PostgreSQL 15 or later.

## `extension-descriptor-declares-no-capabilities`

Each capability is now declared by the component that knows the fact: the target declares what each database version provides, and the driver what the connection provides. PostgreSQL's adapter declares none, and neither does an extension.

`prisma contract emit` still adds the `capabilities` of every descriptor in the config to the application's contract, and nothing provides an extension's flag. A flag under a namespace other than `db` and `conn`, such as the `postgres` namespace the extensions used, makes the application's contract refused when it is read:

> This contract's required capabilities use the namespace `postgres`, which names no provider. A capability key starts with `db.` for a capability the database provides, or `conn.` for one the connection provides.

A `db.` flag that no PostgreSQL version provides is refused the same way, naming the key. A `conn.` flag that the adapter and driver do not provide makes every application that uses the extension fail to type-check where it creates the client, and a client given a `log` option logs the warning `CONTRACT.CAPABILITIES_NOT_PROVIDED`, because the client checks that its adapter and driver provide each `conn.` key.

Remove the `capabilities` field from the extension's pack metadata, and so from its control and runtime descriptors. Before:

```ts
const pgvectorPackMetaBase = {
  kind: 'extension',
  id: 'pgvector',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  capabilities: {
    postgres: {
      'pgvector.cosine': true,
    },
  },
  authoring: {
    type: pgvectorAuthoringTypes,
  },
  // ...
} as const;
```

After:

```ts
const pgvectorPackMetaBase = {
  kind: 'extension',
  id: 'pgvector',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  authoring: {
    type: pgvectorAuthoringTypes,
  },
  // ...
} as const;
```

An operation or data type is not a capability: it goes through the operation registry and the codecs, as before.

## `extension-capability-flags-removed`

These flags are removed from PostgreSQL contracts. Nothing read them, and no `db.` key replaces them:

- `postgres.orderBy`, `postgres.limit`, `postgres.lateral`, `postgres.jsonAgg` and `postgres.returning`. The `db.lateral`, `db.jsonAgg` and `db.returning` flags, which were `sql.lateral`, `sql.jsonAgg` and `sql.returning`, remain.
- `sql.enums`. MySQL and MariaDB contracts keep it, as `db.enums`.
- `postgres.pgvector.cosine`, `postgres.postgis.geometry` and `postgres.paradedb/bm25`, which the pgvector, PostGIS and ParadeDB extensions declared.

The `contract-hash-inputs` script removes them from the extension's stored contract and snapshots. Remove any code, type or test fixture of the extension that reads or writes them.

## `extension-client-goes-by-the-contract`

The SQL runtime used to add the capabilities of the target, adapter, driver and extensions to the contract's. It no longer does: the contract's list is the list, and the query builder and the ORM client offer exactly what it holds.

`createExecutionContext` from `@prisma/orm-family-sql/runtime` ignores its `driver` option, and Prisma 8.0 removes it. Remove it now. Before:

```ts
const context = createExecutionContext({ contract, stack, driver });
```

After:

```ts
const context = createExecutionContext({ contract, stack });
```

A contract stores what it requires as `requiredCapabilities`, the flags grouped under `db` for the database and `conn` for the connection, for example `"requiredCapabilities": { "db": { "returning": true }, "conn": { "interactiveTransactions": true } }`. A contract the extension builds by hand, for example in a test, must list every capability the code under test uses there. Take the flags from a contract emitted with the same list.

`transaction()` on the PostgreSQL client, a serverless connection or a Supabase role-bound client needs the contract to require `conn.interactiveTransactions`. Without it, the callback is a type error that names the flag, and the call throws `ORM.CAPABILITY_MISSING`:

> `transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. To enable it, add `conn.interactiveTransactions` to your contract's required capabilities.

Extension code that runs transactions through an application's client should check the flag in `contract.requiredCapabilities.conn.interactiveTransactions` before it calls `transaction()`, or call `interactiveTransactionsAvailable(contract)` from `@prisma/orm-family-sql/runtime`, as `@prisma/orm-better-auth` does for its `transaction` option.

A package that adds a SQL target answers what a database lacks of the contract's `db.` keys through `databaseCapabilitiesNotProvided` on its control target descriptor (`SqlControlTargetDescriptor`), which returns a `DatabaseCapabilitiesNotProvided` value from `@prisma/orm-framework/components/control`: the database's name and at least one finding. The SQL family renders it with the framework's text function, and the CLI prints that text. It is optional, and the PostgreSQL target is the model.

## `extension-capability-exports-moved`

Change these, if the extension has them. The old import paths and the ignored last argument of `renderLoweredSql` keep compiling until Prisma 8.0 removes them. `pgVersion` is gone now, and `postgresAdapterCapabilities` is empty, so code that reads one of its flags no longer compiles:

| Before | After |
| --- | --- |
| `postgresAdapterCapabilities` from `@prisma/orm-target-postgres/adapter/adapter` | `postgresAdapterCapabilities` from `@prisma/orm-target-postgres/adapter/capabilities` |
| The flags that `postgresAdapterCapabilities` listed | `postgres15` to `postgres18` from `@prisma/orm-postgres/contract-builder` or `@prisma/orm-postgres/config`, or the table they are built from, `postgresCapabilitiesByVersion` (one row per version, each with its flags under `db`) from `@prisma/orm-target-postgres/target/server-version` |
| `renderLoweredSql(ast, contract, codecs, dataTypeLookup, capabilities)` from `@prisma/orm-target-postgres/adapter/sql-renderer` | `renderLoweredSql(ast, contract, codecs, dataTypeLookup)`: drop the last argument, which is ignored |
| `POSTGRES_MIN_SERVER_VERSION` from `@prisma/orm-target-postgres/target/server-version` (or `@prisma/orm-postgres/target/server-version`) | `POSTGRES_MIN_SERVER_VERSION` from `@prisma/orm-target-postgres/target/server-version-range` (or `@prisma/orm-postgres/target/server-version-range`) |
| `pgVersion` (text) on `PostgresDatabaseSchemaNode` and `PostgresDatabaseSchemaNodeInput` from `@prisma/orm-target-postgres/target/types` | `serverVersionNumber`: the server's `server_version_num` as a number, such as `150004` for 15.4, or `undefined` when it could not be read |

`postgresAdapterCapabilities` is now an empty set. The driver's set, `postgresDriverCapabilities`, `{ conn: { interactiveTransactions: true } }`, is in `@prisma/orm-target-postgres/driver/capabilities`. `POSTGRES_MIN_SERVER_VERSION` is still `'15'`. It is the oldest entry in the list of supported PostgreSQL versions, which `@prisma/orm-target-postgres/target/server-version-range` exports with `POSTGRES_NEWEST_VERSION` and `PostgresVersion`; that entry point imports nothing. The version table in `@prisma/orm-target-postgres/target/server-version` has one row for each of those versions, and a test checks that its first row is `POSTGRES_MIN_SERVER_VERSION`.
