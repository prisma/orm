---
changes:
  - id: postgres-contract-lists-required-capabilities
    summary: |
      A PostgreSQL contract now lists every capability it requires, where the contract is written: `defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver], ... })`, the config's contract entry `{ path: './prisma/contract.prisma', requiredCapabilities: [...postgres18, ...postgresDriver] }`, or `prisma7Schema(path, { requiredCapabilities: [...postgres18, ...postgresDriver] })`. Each key names who provides it: `db.` for the database, such as `db.returning`, and `conn.` for the connection, such as `conn.interactiveTransactions`. `postgres15` to `postgres18` list what each PostgreSQL version provides, and `postgresDriver` what the driver's connection provides; import them beside `defineContract` or `defineConfig`. A contract without the list still works: it requires the newest version's list and the driver's, and `prisma contract emit` warns with `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED` until the list is added. Prisma 8.0 requires the list. Add the list, run `prisma contract emit` after the `contract-hash-inputs` script, then sign each database as the `contract-hash-inputs` instructions say.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '@prisma/orm-postgres/(?:config|contract-builder)[''"]'
  - id: postgres-config-without-define-config-passes-capabilities
    summary: |
      A config that builds a PostgreSQL contract source itself, with `prismaContract` or `prisma7Contract`, passes the source `requiredCapabilities: postgresRequiredCapabilities([...postgres18, ...postgresDriver])` from `@prisma/orm-postgres/config`. Without it, a source passed to the PostgreSQL `defineConfig` requires the newest version's list and the driver's and `prisma contract emit` warns, until Prisma 8.0. A config built with the core `defineConfig`, which names the target, adapter and driver itself, gets no default: its next `prisma contract emit` writes a contract that lists no capabilities, so the features that need a capability, such as `transaction()`, are refused, includes still work with one query per relation, and a schema with a scalar list or `@@check` does not emit. Add the `requiredCapabilities` line before emitting.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprisma(?:7)?Contract\s*\('
  - id: postgres-emitted-contract-is-emitted-again
    summary: |
      A PostgreSQL `contract.json` and the migration snapshots a release candidate wrote store what the contract requires as `capabilities`, with `sql.` and `postgres.` keys. This release refuses to read such a `contract.json`, with `CONTRACT.VALIDATION_FAILED`. A migration snapshot a release candidate wrote is refused before that, with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because its storage hash was computed by the old hash rules. The `contract-hash-inputs` script of this release rewrites both, and `prisma contract emit` then writes the contract's own list.
    detection:
      glob: "**/contract.json"
      matches:
        - '(?<![\s\S])(?=[\s\S]*"target"\s*:\s*"postgres")(?![\s\S]*"requiredCapabilities")'
  - id: postgres-transaction-needs-interactive-transactions
    summary: |
      `transaction()` on a PostgreSQL client, a serverless connection or a Supabase role-bound client needs the contract to require `conn.interactiveTransactions`. `postgresDriver` lists it; a list that leaves it out makes the callback passed to `transaction()` a type error, and makes `transaction()` throw `ORM.CAPABILITY_MISSING` at run time.
  - id: postgres-hand-built-contract-lists-capabilities
    summary: |
      A contract stores what it requires as `requiredCapabilities`, with every flag under `db` or `conn`. The client no longer adds its target's, adapter's and driver's capabilities to the contract's. A contract built by hand, not emitted, must list every capability it uses there, and code that reads a contract's capabilities reads `requiredCapabilities`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.capabilities\s*(?:\?\.|\.)\s*(?:sql|postgres)\b|\.capabilities\s*(?:\?\.)?\[\s*[''"](?:sql|postgres)\b'
        - '\bcapabilities[''"]?\s*:\s*\{\s*[''"]?(?:sql|postgres)[''"]?\s*:'
  - id: postgres-signing-refuses-servers-older-than-15
    summary: |
      `prisma db verify`, `prisma db sign`, `prisma db migrate`, `prisma db update` and `prisma db init` now refuse a PostgreSQL database that does not provide what the contract requires of it, and every server older than PostgreSQL 15.
  - id: postgres-capability-flags-removed
    summary: |
      PostgreSQL contracts no longer list `postgres.orderBy`, `postgres.limit`, `postgres.lateral`, `postgres.jsonAgg`, `postgres.returning`, `sql.enums`, `postgres.pgvector.cosine`, `postgres.postgis.geometry` or `postgres.paradedb/bm25`. Nothing read them, and no `db.` key replaces them. Remove any reference to them.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bpostgres\.(?:orderBy|limit|lateral|jsonAgg|returning)\b'
        - 'pgvector\.cosine|postgis\.geometry|paradedb/bm25'
  - id: postgres-capability-exports-moved
    summary: |
      `postgresAdapterCapabilities` is now empty, and `@prisma/orm-target-postgres/adapter/capabilities` is its new home. The import from `@prisma/orm-target-postgres/adapter/adapter` keeps working until Prisma 8.0 removes it. The database's capabilities are in `postgresCapabilitiesByVersion` from `@prisma/orm-target-postgres/target/server-version`. `PostgresDatabaseSchemaNode.pgVersion` is replaced by `serverVersionNumber`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bpostgresAdapterCapabilities\b'
        - '\bpgVersion\b'
---

# A PostgreSQL contract lists the capabilities it requires

These changes apply to a project on `@prisma/orm-postgres`. Do them in the order below.

## `postgres-contract-lists-required-capabilities`

A capability is a fact that a database version or a connection provides, and that a contract requires. Each capability's key names who provides it: `db.` for the database, such as `db.lateral`, and `conn.` for the connection, such as `conn.interactiveTransactions`. A contract's capabilities used to come from the adapter. Now you write, where the contract is written, the list of every capability the contract requires. Nothing is added to it.

The list is recommended now and required from Prisma 8.0. A contract that does not list them requires the newest PostgreSQL version's list and the driver's, the list `prisma orm init` writes, and the commands that load the contract source, `prisma contract emit` and `prisma contract print` among them, warn until you add it. The warning shows what to write, with its import, as `prisma orm init` writes it. For a Prisma schema given as `contract: './prisma/contract.prisma'` it reads:

```text
Your contract does not list the capabilities it requires, so it requires those of the newest PostgreSQL version and of the driver. Prisma 8.0 removes this default and requires the list. Write this as the contract entry in the config, with its import:

contract: {
  path: "./prisma/contract.prisma",
  requiredCapabilities: [...postgres18, ...postgresDriver],
}

import { postgres18, postgresDriver } from '@prisma/orm-postgres/config';
```

Its code is `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. It does not change emit's exit code.

### 1. Choose the lists

`@prisma/orm-postgres/contract-builder` and `@prisma/orm-postgres/config` export one list for each supported PostgreSQL version, `postgres15`, `postgres16`, `postgres17` and `postgres18`, and `postgresDriver`, what the connection of the PostgreSQL driver provides. Each is a list of capability keys as error messages print them, such as `db.returning`.

Spread the list of the oldest PostgreSQL version the contract must run on, and the driver's: `[...postgres18, ...postgresDriver]`. If production runs PostgreSQL 16 and development runs 17, use `postgres16`. A database newer than 18 provides what 18 provides. Today all four versions provide the same capabilities, so the version you choose does not change the emitted contract. It will matter when a later release adds a version with new features.

To leave a capability out, filter it out or write the keys yourself:

```ts
requiredCapabilities: [
  ...postgres18.filter((capability) => capability !== 'db.insertOnConflictTarget'),
  ...postgresDriver,
],
```

A list that leaves out `postgresDriver` does not require `conn.interactiveTransactions`, so the callback passed to `transaction()` is a type error. See `postgres-transaction-needs-interactive-transactions`.

### 2. Write the list where the contract is written

There are four forms. Change each one the project has.

A contract written in TypeScript lists them in `defineContract`, from `@prisma/orm-postgres/contract-builder`. Before:

```ts
import { defineContract } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract({ extensions: { pgvector } }, ({ field, model }) => ({
  // ...
}));
```

After:

```ts
import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver], extensions: { pgvector } },
  ({ field, model }) => ({
    // ...
  }),
);
```

Under the PostgreSQL `defineConfig`, `prisma contract emit` warns without the list, saying to add `requiredCapabilities: [...postgres18, ...postgresDriver]` in `defineContract` with the import from `@prisma/orm-postgres/contract-builder`. Building the contract elsewhere, such as in a test, prints nothing, and so does emit under the core `defineConfig`: the contract then gets the default list silently.

An empty list throws:

> State the capabilities your contract requires in requiredCapabilities in defineContract. The list is empty.

A capability set, such as `{ db: { returning: true } }`, is refused as not a list:

> requiredCapabilities in defineContract is not a list. State the capabilities your contract requires as a list of capability keys.

An entry that is not a capability key is refused by name. A key starts with `db.` or `conn.`, so a key in the form a release candidate's `contract.json` used, such as `sql.returning`, is refused too. For example:

> requiredCapabilities in defineContract lists "returning", which is not a capability key. A key is `db.` for a capability of the database or `conn.` for one of the connection, followed by its flag, such as `db.returning`.

The config and `prisma7Schema` refuse the same three cases, naming where they take the list. These refusals have the code `CONTRACT.ARGUMENT_INVALID`.

A `db.` key that no PostgreSQL version provides, such as a mistyped one, is written to the contract as it is. `prisma db sign`, `prisma db verify` and the migration commands then refuse every database for it, with `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` (`MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED` from the migration commands):

> Your contract requires unrecognized database capabilities (db.notAThing). They are not provided by any known PostgreSQL version. Remove them from your contract's required capabilities.

A contract written in the Prisma schema language lists them in the config's contract entry, in the `defineConfig` from `@prisma/orm-postgres/config`. The contract path becomes an object. Before:

```ts
import { defineConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: defineConfig({
    contract: './prisma/contract.prisma',
  }),
});
```

After:

```ts
import { defineConfig, postgres18, postgresDriver } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: defineConfig({
    contract: {
      path: "./prisma/contract.prisma",
      requiredCapabilities: [...postgres18, ...postgresDriver],
    },
  }),
});
```

A `.prisma` path without the list, or an entry `{ path }` without it, still works, and `prisma contract emit` prints the warning quoted at the start of this section.

A config whose contract is a TypeScript file (`contract: './prisma/contract.ts'`) does not change. The TypeScript contract lists its capabilities in `defineContract`, so the config refuses `requiredCapabilities` beside a `.ts` path.

A Prisma 7 schema read with `prisma7Schema` takes the list in a second argument. Before:

```ts
contract: prisma7Schema('prisma/schema.prisma'),
```

After:

```ts
contract: prisma7Schema('prisma/schema.prisma', {
  requiredCapabilities: [...postgres18, ...postgresDriver],
}),
```

Without it, `prisma contract emit` warns and shows that call, with the import of the lists.

The fourth form, a contract source the config builds itself, is in `postgres-config-without-define-config-passes-capabilities` below.

### 3. Emit the contract

The `contract-hash-inputs` instructions of this release have you run their script on the project and then `prisma contract emit`. That emit is this step: run it after the script, once the list is written.

```sh
prisma contract emit
```

`contract.json` and `contract.d.ts` change. They store the list as `requiredCapabilities`, with exactly the keys the list names, plus any flags an extension in the config still declares, so they lose the flags in `postgres-capability-flags-removed` and gain `conn.interactiveTransactions` when the list spreads `postgresDriver`. Commit them.

### 4. Sign each database with the `contract-hash-inputs` steps

Signing now checks that the database provides every capability the contract requires of it, and refuses to sign when it does not. A database signed by an earlier release was signed without that check, so its signature does not yet promise that the database satisfies the contract. Signing again makes that check. `prisma db migrate`, `prisma db update` and `prisma db init` make the same check before they change the database.

Do not sign here. The `contract-hash-inputs` instructions of this release, in their step on signing every database in the deploy, say which command each database gets: most get `prisma db sign --no-advance-ref`, a database that is behind is signed at a migration directory, and a database created later is not signed. That signing makes this check, so following them completes this step.

## `postgres-config-without-define-config-passes-capabilities`

A config that builds its contract source itself, with `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider` or `prisma7Contract` from `@prisma/orm-family-sql/contract-prisma7/provider`, passes the source its required capabilities, from `postgresRequiredCapabilities` in `@prisma/orm-postgres/config`. It takes the same list as the other forms. The target, adapter and driver no longer add capabilities to the contract.

Before:

```ts
contract: prismaContract('./prisma/contract.prisma', {
  target: postgres,
  createNamespace: postgresCreateNamespace,
}),
```

After:

```ts
import {
  postgres18,
  postgresDriver,
  postgresRequiredCapabilities,
} from '@prisma/orm-postgres/config';

contract: prismaContract('./prisma/contract.prisma', {
  requiredCapabilities: postgresRequiredCapabilities([...postgres18, ...postgresDriver]),
  target: postgres,
  createNamespace: postgresCreateNamespace,
}),
```

A source given no `requiredCapabilities` and passed to the PostgreSQL `defineConfig`, as `contract: prismaContract(...)`, still works until Prisma 8.0, a schema with a scalar list or `@@check` included: it is read with the newest version's list and the driver's, its contract requires them, and `prisma contract emit` warns and shows the `requiredCapabilities` line above with its import.

A config built with the core `defineConfig`, from `@prisma/orm-toolchain/cli/config-types` or `@prisma/orm-framework/config/config-types`, which names the target, adapter and driver itself, gets no default, because only the PostgreSQL `defineConfig` knows it. A source given no `requiredCapabilities` writes, on the next `prisma contract emit`, a contract that lists no capabilities, with no warning. The client then refuses the features that need a capability: `transaction()` is a type error and throws `ORM.CAPABILITY_MISSING`, and row locks, `distinctOn`, skip-on-conflict writes, prepared reads with includes, and writes that read back their rows through `db.returning`, such as a `create()` whose key the database generates, are refused with the same code. Includes still work, with one query per relation. A schema with a scalar list (`String[]`) or `@@check` does not emit at all. So add `requiredCapabilities: postgresRequiredCapabilities([...postgres18, ...postgresDriver])` to the source, and `import { postgres18, postgresDriver, postgresRequiredCapabilities } from '@prisma/orm-postgres/config';` to the config, before emitting. `postgresRequiredCapabilities` refuses a missing list.

Then emit and sign, as in steps 3 and 4 above.

## `postgres-emitted-contract-is-emitted-again`

A `contract.json` that a release candidate emitted, and each migration snapshot under `migrations/`, stores what the contract requires as `capabilities`, with keys such as `sql.returning` and `postgres.distinctOn`. This release stores it as `requiredCapabilities`, with `db.` and `conn.` keys, and refuses to read a `contract.json` that still has `capabilities`, with `CONTRACT.VALIDATION_FAILED`:

> This contract was written by an earlier release of Prisma, whose list of the capabilities a contract requires this release cannot read. This release stores it as `requiredCapabilities`, with each key prefixed by who provides it, `db.` for the database or `conn.` for the connection. Run the `contract-hash-inputs` upgrade script on the project, which rewrites the emitted contract and every migration snapshot, then emit the contract again with `prisma contract emit`.

A command that reads a migration snapshot the release candidate wrote refuses it before that check, with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because its storage hash was computed by the old hash rules. The client, `prisma db sign`, `prisma db verify` and the migration commands all read these files, so each refuses until they are rewritten.

The `contract-hash-inputs` script of this release rewrites every one of them, and, where it finds it, the type of the list in the `contract.d.ts` beside each: it renames the field, gives each key its new prefix, and drops the flags in `postgres-capability-flags-removed`. Its own instructions describe how to run it. `prisma contract emit` cannot rewrite a snapshot, so the script is the only way to bring a snapshot to this release. After the script, run `prisma contract emit` (step 3 above), which writes the contract's own list.

## `postgres-transaction-needs-interactive-transactions`

`transaction()` on the PostgreSQL client, on a serverless connection, and on a Supabase role-bound client now needs the contract to require `conn.interactiveTransactions`. The PostgreSQL driver provides it, and `postgresDriver` lists it, so a contract that spreads `postgresDriver` into its list has it.

For a contract without it, the callback passed to `transaction()` is a type error that names `conn.interactiveTransactions`, and calling it throws `ORM.CAPABILITY_MISSING`:

> `transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. To enable it, add `conn.interactiveTransactions` to your contract's required capabilities.

With `@prisma/orm-better-auth`, `prismaAdapter(db, { transaction: true })` needs the same capability in the client's contract.

## `postgres-hand-built-contract-lists-capabilities`

A contract stores what it requires as `requiredCapabilities`, the flags grouped under `db` for the database and `conn` for the connection:

```json
"requiredCapabilities": {
  "db": { "returning": true, "lateral": true, "distinctOn": true },
  "conn": { "interactiveTransactions": true }
}
```

The client used to add the capabilities of its target, adapter and driver to the contract's. It no longer does: it offers exactly what the contract lists. An emitted contract already lists what it needs. A contract built by hand, for example a JSON object written in a test, must list every capability the code uses in `requiredCapabilities`. Take the flags from a contract emitted with the same list. A namespace other than `db` and `conn` is refused when the contract is read, for example:

> This contract's required capabilities use the namespace `sql`, which names no provider. A capability key starts with `db.` for a capability the database provides, or `conn.` for one the connection provides.

Code that reads a contract's capabilities reads `contract.requiredCapabilities`: `contract.capabilities.sql.returning` becomes `contract.requiredCapabilities.db.returning`, and `contract.capabilities.postgres.distinctOn` becomes `contract.requiredCapabilities.db.distinctOn`.

## `postgres-signing-refuses-servers-older-than-15`

`prisma db verify`, `prisma db sign`, `prisma db migrate`, `prisma db update` and `prisma db init` read the server's version and check that it provides every capability the contract requires of the database, its `db.` keys. On failure, nothing is signed and nothing is changed. Verification reports the code `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`, and the migration commands report `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`.

A server older than PostgreSQL 15 is always refused. For example, for PostgreSQL 14.10:

> This release of Prisma requires PostgreSQL 15 or later. This database runs PostgreSQL 14.10. Upgrade the database to PostgreSQL 15 or later.

Upgrade such a database to PostgreSQL 15 or later. When the server's version cannot be read, the refusal says:

> Prisma could not read this database's PostgreSQL version, so it cannot check that the database provides what your contract requires. Check that the connection reaches a PostgreSQL server, and that SHOW server_version_num returns its version there.

Point the connection at a PostgreSQL server that reports its version, then run the command again.

## `postgres-capability-flags-removed`

These flags are removed from PostgreSQL contracts. Nothing read them, and no `db.` key replaces them:

- `postgres.orderBy`, `postgres.limit`, `postgres.lateral`, `postgres.jsonAgg` and `postgres.returning`. The `db.lateral`, `db.jsonAgg` and `db.returning` flags, which were `sql.lateral`, `sql.jsonAgg` and `sql.returning`, remain.
- `sql.enums`. MySQL and MariaDB contracts keep it, as `db.enums`.
- `postgres.pgvector.cosine` from `@prisma/orm-extension-pgvector`, `postgres.postgis.geometry` from `@prisma/orm-extension-postgis` and `postgres.paradedb/bm25` from `@prisma/orm-extension-paradedb`.

The `contract-hash-inputs` script removes them from `contract.json`, `contract.d.ts` and each snapshot. Remove them from any contract you build by hand, and from any code or type that names them.

## `postgres-capability-exports-moved`

Change these, if the project has them. The old import path of `postgresAdapterCapabilities` keeps working until Prisma 8.0 removes it, but the set is empty now, so code that reads one of its flags no longer compiles. `pgVersion` is gone now:

| Before | After |
| --- | --- |
| `postgresAdapterCapabilities` from `@prisma/orm-target-postgres/adapter/adapter` | `postgresAdapterCapabilities` from `@prisma/orm-target-postgres/adapter/capabilities`, or from `@prisma/orm-postgres/adapter/capabilities` |
| The flags that `postgresAdapterCapabilities` listed | `postgres15` to `postgres18` from `@prisma/orm-postgres/contract-builder` or `@prisma/orm-postgres/config`, or the table they are built from, `postgresCapabilitiesByVersion` (one row per version, each with its flags under `db`) from `@prisma/orm-target-postgres/target/server-version` |
| `pgVersion` (text) on `PostgresDatabaseSchemaNode` from `@prisma/orm-target-postgres/target/types` | `serverVersionNumber`: the server's `server_version_num` as a number, such as `150004` for 15.4, or `undefined` when it could not be read |

`postgresAdapterCapabilities` is now an empty set: every flag in `postgresCapabilitiesByVersion` is a fact about the database, and the target declares those by version. The driver's set, `postgresDriverCapabilities`, `{ conn: { interactiveTransactions: true } }`, is in `@prisma/orm-postgres/driver/capabilities` and `@prisma/orm-target-postgres/driver/capabilities`.
