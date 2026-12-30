---
changes:
  - id: contract-hash-inputs
    summary: |
      Every storage, profile and execution hash takes a new value, once: each now covers only its own section of the contract, and no longer the target or the family, and the rules that compute them do not change again within Prisma 8. Before upgrading, deploy every pending migration, the application's and every extension's, to every database with the release you are on: the upgrade assumes every database is at the newest contract. Then upgrade Prisma in a release of its own: run the colocated script on the project, which rewrites every hash in the emitted contract, `contract.d.ts`, the snapshot directories, each `migration.json` and `ops.json`, each ref file and each `migration.ts`, and renames each contract's `capabilities` to `requiredCapabilities` with keys prefixed by who provides them (`db.` or `conn.`), then `prisma contract emit`, and commit. This release refuses a contract or snapshot that still has `capabilities`. If the emitted contract's storage hash then differs from the one the script wrote, because the contract source holds a `false`, `[]` or `{}` that the earlier release left out of `contract.json`, plan a migration for it in the same release. That release's deploy runs `prisma db sign --no-advance-ref` (signed at the directory name of the migration before that new one, if there is one, such as `prisma db sign --no-advance-ref 20261128T0807_add_post_meta`; with `--force` where the change policy permits only migrations) and then `prisma db migrate` against every database that existed before it; a database created later needs only `prisma db migrate`. A database with at least one of the application's migrations, and none of an extension's, still pending is signed at the directory name of the migration it is at; a database with nothing pending is signed with plain `prisma db sign --no-advance-ref`, never at a directory.
    script: ./scripts/contract-hash-inputs/contract-hash-inputs.ts
---

# A contract's hashes cover only what the contract means

## `contract-hash-inputs`

A contract has three hashes: the storage hash (`storage.storageHash`), which names the database schema the contract describes; the profile hash (`profileHash`); and the execution hash (`execution.executionHash`). Until this release each covered its own section inside a stand-in contract with a fixed `schemaVersion` and blank fields. Now each covers only its own section, and no longer the target or the family. So a project that moves to another target with the same storage, such as from MySQL to MariaDB, keeps its storage hashes, and with them its migrations, snapshots and refs; its profile hash changes where the capabilities differ, as they do from MySQL to MariaDB, and each database is signed again with `prisma db sign`. So every hash in your project changes once, and from `8.0.0` the rules that compute them do not change within the major version.

The storage hash names a contract everywhere Prisma refers to one: the snapshot directories under `migrations/snapshots/<hash>/`, the `from` and `to` of each `migration.json` and the query plans of a data transform in its `ops.json` (and so its `migrationHash`), the `hash` of each ref file, the snapshot imports and hash literals of each `migration.ts`, and the contract signature Prisma writes in each database. All of them must move to the new hashes together.

### 1. Bring every database to the newest contract first

This is the normal path. The release that upgrades Prisma assumes that every database is at the newest contract, the application's and every extension's.

Before you upgrade Prisma, deploy every pending migration to every database the project uses (development, staging, production and any other) with the release you are on now, application and extension migrations alike. Upgrade each extension to its latest version for that release first, and deploy its migrations too: an extension's version for this release adds no migration. Each database is then at the newest contract, and the upgrade's own release carries no migration, except in the one case step 4 describes. `prisma migration status`, run against a database, lists the migrations still pending in each space.

The upgrade signs each database at the newest contract, which is safe only for a database that is already there. Signing a database that is behind either fails, because its schema does not match, and leaves `db migrate` refusing to run, or, when its pending migrations only drop something or move data, succeeds and marks it as up to date, so those migrations never run. A database that is still behind when the upgrade is deployed is covered in step 5, under "A database that is still behind".

### 2. Upgrade Prisma and run the script

Upgrade Prisma in a release of its own, with no new migration of your own in it. The script works on files with or without `formatVersion`, and leaves their format as it is, so it does not matter whether you have run the upgrade step for the stored-file format version (`stored-files-format-version`). Commit your work, so the script's changes can be reviewed and undone with git. Then run the script from the project root:

```sh
node <path-to-this-guide>/scripts/contract-hash-inputs/contract-hash-inputs.ts
```

Node 24 or later runs the TypeScript script directly. It reads and writes files only and needs no database. It walks the project, skipping `node_modules`, `dist`, `build` and directories whose name starts with a dot, and finds the same files the format version script does: every contract (any `*.json` file with `targetFamily` and `storage`, so the emitted `contract.json` and each snapshot), every `migration.json` with an `ops.json` beside it, and every ref file.

First it checks every contract: each stored hash, and each snapshot directory's name, must be the hash the old rules or the new rules give the contract's content. A storage hash that matches neither means the file was edited by hand or comes from another release. The script then changes no file, names each such file, and exits 1. Restore the file from version control, or emit it again if it is the emitted contract (`prisma contract emit` does not rewrite a snapshot), and run the script again. It does the same for a `migration.json` whose `migrationHash` does not match the migration. Two kinds of snapshot are accepted although a stored hash does not match. An earlier release may have written a snapshot's profile or execution hash by other rules, and no version of the file has the right one; `prisma db sign <contract reference>` copies a snapshot's profile hash into the database's contract signature, so the script gives such a snapshot the hashes its content gives, before any database is signed, and lists it. And the upgrade steps that renamed MongoDB indexes and field storage names rewrote snapshots in place and kept their storage hashes, because contract signatures, the ledger and migrations name a snapshot by its hash; such a MongoDB snapshot, whose directory name and stored hash agree, takes the new hash of its content, every file that names it follows, and the script lists it.

Then it computes each contract's new hashes and rewrites, keeping every other byte of each file:

- the list of capabilities in every contract, and its type in the `contract.d.ts` beside it, described below;
- the storage, profile and execution hash in every contract, and the same hashes in the `contract.d.ts` beside it;
- the name of each snapshot directory, `snapshots/<old>/` to `snapshots/<new>/`;
- `from` and `to` in every `migration.json`, each old storage hash in the `ops.json` beside it (a data transform's query plans carry the storage hash of the contract they were built for), and its `migrationHash`, which covers both (the rule for the migration hash is unchanged);
- `hash` in every ref file;
- each old storage hash in every `migration.ts`, which names its snapshots in its imports.

A contract stored the capabilities it requires as `capabilities`, each key in the namespace of its vocabulary: `sql.` for a key the SQL targets share, `postgres.` for PostgreSQL's own. This release stores them as `requiredCapabilities`, each key in the namespace of who provides it: `conn.interactiveTransactions` for the connection, and `db.` for every other key, which the database provides. So `sql.returning` becomes `db.returning` and `postgres.distinctOn` becomes `db.distinctOn`. The script renames the field and the keys in every contract and snapshot, and the type of the list in the `contract.d.ts` beside each. A PostgreSQL contract also loses the nine keys the release candidates wrote that nothing reads: `postgres.jsonAgg`, `postgres.lateral`, `postgres.limit`, `postgres.orderBy`, `postgres.returning`, `postgres.paradedb/bm25`, `postgres.pgvector.cosine`, `postgres.postgis.geometry` and `sql.enums`; and any contract loses the keys in a namespace other than `sql` and `postgres`, such as one an extension declared in an earlier release, which nothing reads either. The profile hash it writes covers the renamed list. This release refuses to read a contract that still has `capabilities`, and `prisma contract emit` cannot write a snapshot again, so the script is the only way to bring a snapshot to this release. A contract a development build wrote, with `requiredCapabilities` grouped by provider (`{ "db": { "returning": true } }`), gets the sorted list too, of the keys it sets to `true`; a contract already in the list form keeps it.

It prints each file it rewrote, each directory it renamed, each hash it replaced and each contract whose capabilities it renamed. A snapshot directory's new name may already exist: `prisma contract emit` with this release writes an extension's snapshot under its new hash, for example when you ran it at the end of the format version step. When the contract in that directory gives the same storage hash, the script keeps that directory as it is, removes the old one, and lists both; snapshots are named by storage hash, and two contracts with the same storage share one. Otherwise it changes no file and names both directories. If you ran `prisma contract emit` with this release before the script, and the contract source holds a value the earlier release left out (step 4), the emitted contract's storage hash differs from the new hash of the contract the earlier release wrote, which is the one your databases are at. The script gives every snapshot, migration and ref that named the old hash that new hash, whether or not a snapshot of the contract is left. It leaves the emitted contract as it is and lists it with both hashes, on every run; step 4 says what to do. A second run changes nothing. A run that stops partway, for example on a full disk, leaves each file either as it was or rewritten, and running the script again finishes the upgrade.

The script exits 1 without changing that file when it cannot finish one:

- A `migration.json` or ref file names a storage hash that no contract or snapshot in the project has, so the script cannot tell its new value. Prisma copies an extension's migrations into `migrations/<extension>/`, without a snapshot of every contract in between. For a migration there, delete its folder: after you upgrade the extension, `prisma contract emit` writes it again from the extension's new version, with the new hashes, and the script accepts it from then on, because those migrations lead to the extension's head, which already has its new hash. Restore anything else from version control, or set a ref again with `prisma migration ref set` after the upgrade.
- A contract file that is not a snapshot, and whose storage hash no migration, ref or snapshot names, such as a hand-made test fixture, has a hash its content does not give. The script leaves it alone and prints the hashes its content gives; set them, or emit it again if Prisma writes it. The rest of the project is still upgraded.
- A `contract.json` has neither `formatVersion` nor `schemaVersion`, so no release of Prisma wrote it. The script leaves it alone.
- A `contract.d.ts` names a hash that is not one of its contract's. Emit the contract again with `prisma contract emit` (or, for a snapshot, restore both files from version control) and run the script again.
- A contract's capabilities cannot be renamed: two old keys become one key with different values (such as `sql.distinctOn: false` beside `postgres.distinctOn: true`, which both become `db.distinctOn`), the file has both `capabilities` and `requiredCapabilities`, `requiredCapabilities` is neither a list of strings nor an object, or a `sql` or `postgres` namespace of `capabilities`, or a provider of a grouped `requiredCapabilities`, is not an object. The script changes no file and names the contract and the reason. Emit the contract again with `prisma contract emit` if Prisma writes it, or fix the file by hand (for a snapshot, keep one value per key and one of the two fields), and run the script again.

### 3. Upgrade every extension with Prisma

An extension package bundles a contract and migrations with its hashes, and this release checks them when it loads the extension. An extension built for an earlier release fails to load with `MIGRATION.DESCRIPTOR_HEAD_HASH_MISMATCH`, whose message names the extension. Upgrade each extension to its version for this release in the same change. Its migrations that are already in your databases come with it, renamed to the new hashes; step 1 already applied them.

### 4. Emit the contract and commit

Run `prisma contract emit` and commit the result with the script's changes. It writes the emitted contract, with the storage and execution hashes the script wrote, and the files Prisma keeps for each extension under `migrations/<extension>/`. The profile hash covers the contract's `requiredCapabilities`. For a PostgreSQL contract, `contract emit` writes the list the contract gives in `requiredCapabilities`. A PostgreSQL contract that gives none is covered by this release's capability instructions (`capabilities-by-database-version`): under the PostgreSQL `defineConfig` it requires the newest supported version's list and the driver's, with a warning, but a `prismaContract` or `prisma7Contract` source under the core `defineConfig` gets no list at all. For other databases it takes them from the target and the adapter. When this release writes the same capabilities as your release did, the emitted contract keeps the profile hash the script wrote. When it writes different ones, the emitted contract has this release's list and the profile hash of that list. That happens for every contract that now requires `conn.interactiveTransactions`, which no release candidate's contract listed: every MySQL, MariaDB and SQLite contract, and a PostgreSQL contract whose list spreads `postgresDriver` or that takes the default. It happens too for a PostgreSQL list that differs from what the release candidate wrote. That is expected: step 5 signs each database with the emitted contract.

#### When the emitted contract gets a different storage hash

The earlier release left out almost every `false`, `[]` and `{}` in the storage section when it wrote `contract.json`. This release keeps every such value except the defaults each family names as the same as leaving the value out, such as an index's `unique: false`. The values the earlier release left out and this release keeps include a PostgreSQL index's options, a type's parameters, a value set member that is an object (such as `{ "round": false }`), the entries an extension pack adds to storage, a MongoDB index's partial filter expression, a MongoDB collation's `backwards: false` and `normalization: false`, a MongoDB collection's storage engine and clustered index options, and a MongoDB validator's `additionalItems: false`. For example, an index with the options `{ fastupdate: false }` was written with the options `{}`, and its migration created the index without `fastupdate = false`. This release keeps those values. If your contract source holds one, the script gives the stored contract, without the value, its new hash, and `prisma contract emit` then writes the value back and a different storage hash. To tell, compare the emitted contract's `storageHash` with the new hash the script printed for it under "Storage hashes (old -> new)", or, if you ran `prisma contract emit` before the script, read the list of such contracts that the script prints; `git diff` on `contract.json` also shows the value restored. The same happens to a default generator's parameters, but they are in the execution section, not in storage: `prisma contract emit` writes such a value back and gives the contract a new execution hash, which no database or migration checks, so it needs no migration. After `prisma contract emit`, the file may also list a table's foreign keys and a collection's MongoDB indexes in a new order, which changes no hash; only the `storageHash` comparison tells whether the hash changed.

The emitted contract then truly differs from your databases, which were built without the value, so this is the one case where the release that upgrades Prisma carries a migration. Plan it with `prisma migration plan` and review it: it applies the value to the database for the first time. The planner cannot plan every such change. For a change to an index's options, such as `fastupdate`, `prisma migration plan` stops with `MIGRATION.PLANNING_FAILED` and advises `migration new`, so write that migration by hand:

1. Run `prisma migration new --name <name>`. It writes a migration from the contract the `db` ref names, which the script rewrote, to the emitted contract. Where there is no `db` ref, add `--from <hash>`, with the new hash the script printed for the `to` of your last migration.
2. In the new `migration.ts`, import `rawSql` from `@prisma/orm-postgres/migration`, beside `Migration` and `MigrationCLI`, and return one operation that runs the `ALTER INDEX … SET (…)` statement. Name the index as the emitted `contract.json` does, in its `name`. For the `fastupdate` example:

```ts
import { Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';

// in the class that `prisma migration new` wrote:
  override get operations() {
    return [
      rawSql({
        id: 'index.post_meta_gin_3aa57499.fastupdate',
        label: 'Set fastupdate = off on index "post_meta_gin_3aa57499"',
        operationClass: 'widening',
        target: {
          id: 'postgres',
          details: { schema: 'public', objectType: 'index', name: 'post_meta_gin_3aa57499' },
        },
        precheck: [],
        execute: [
          {
            description: 'Set fastupdate = off',
            sql: 'ALTER INDEX "public"."post_meta_gin_3aa57499" SET (fastupdate = off)',
          },
        ],
        postcheck: [],
      }),
    ];
  }
```

3. Run `node <migration directory>/migration.ts`. It writes the migration's `ops.json` and its hash into `migration.json`.

Each database is then at the contract the script's hashes name, which is the `to` of the migration before the new one, not at the emitted contract. So in step 5 sign each database at that migration's directory name, `prisma db sign --no-advance-ref <migration directory name>`, for example `prisma db sign --no-advance-ref 20261128T0807_add_post_meta` (with `--force` where the change policy permits only migrations), and then `prisma db migrate` applies the new migration. This is the route under "A database that is still behind" in step 5, with the directory name of your last migration before the new one.

### 5. Sign every database in that release's deploy

Each database records the storage and profile hash of the contract it was last moved to, in its contract signature. That is the old hash, so each database must be signed with this release. `db sign` checks that the database's schema matches the contract and then writes the new hashes into the signature; it changes no table.

In the deploy of the release that upgrades Prisma, run these two lines, in place of `prisma db migrate`, against every database that existed before that deploy:

```sh
prisma db sign --no-advance-ref
prisma db migrate
```

If step 4 gave the release a migration, name the directory of the migration before it in the first line, as step 4 says.

`--no-advance-ref` keeps `db sign` from writing files into the checkout the deploy runs from. Without it, `db sign` moves the `db` ref of each space it signs, writing `migrations/<space>/refs/db.json` and a snapshot of the signed contract.

A database whose change policy permits only migrations, usually production, refuses `db sign` with "This database's change policy permits only migrations". For it, the first line is `prisma db sign --no-advance-ref --force`. `--force` overrides only the change policy's refusal: `db sign` changes no schema, still checks that the database matches the contract of the application and of each extension before it writes a signature, and leaves the database's policies as they were.

A database created during or after that deploy, such as a preview or test database, has no signature and needs only `prisma db migrate`. Do not run `db sign` on it: it checks the contract against the empty database, which does not match, and exits with code 4, which stops a deploy script before `db migrate` runs. If the same deploy script also creates databases, let it tell the two apart: `prisma db verify --json` reports the code `CONTRACT.SIGNATURE_MISSING` for a database with no signature, and `CONTRACT.SIGNATURE_MISMATCH` for one signed at an old hash. Both exit with code 4, so read the code from the output:

```sh
verify=$(prisma db verify --signature-only --json || true)
case "$verify" in
  *'"code":"CONTRACT.SIGNATURE_MISSING"'*) ;;
  *) prisma db sign --no-advance-ref ;;
esac
prisma db migrate
```

After the deploy, `prisma db verify --signature-only` passes against every database, because each signature then holds the emitted contract's storage and profile hash. Remove the `db sign` line once the release is deployed. Later deploys run `prisma db migrate` alone.

#### A database that is still behind

A database that did not get every migration before the upgrade is behind the newest contract. If at least one of the application's migrations, and none of an extension's, is pending on it, sign it at the contract it is at instead, then let `db migrate` apply the rest:

```sh
prisma db sign --no-advance-ref <migration directory name>
prisma db migrate
```

Add `--force` to the first line where the change policy permits only migrations. `db sign` takes the directory name of a migration as its contract and signs the contract that migration leads to; `db migrate` then applies the migrations after it. Give the name alone, for example `prisma db sign --no-advance-ref 20261128T0807_add_post_meta`, not a path such as `migrations/app/20261128T0807_add_post_meta`: `db sign` looks the name up among the migrations, and a path matches none of them.

The directory must be that of the migration that brought the database to the contract it is at, usually the last one it applied. On PostgreSQL, a database a release candidate set up keeps Prisma's own tables in the schema `prisma_contract`, and until a command that changes the database has moved them to `prisma` (see `prisma-tables-in-prisma-schema`), `migration status` and `migration log` stop with `CONTRACT.PRISMA_SPACE_BEHIND`. Run `prisma db migrate` once first: it moves Prisma's tables, then stops with `MIGRATION.SIGNATURE_NOT_IN_GRAPH` and changes nothing else. That error's advice does not apply here; follow this route. To find the directory, run two commands against the database:

- `prisma migration status` warns "The database's contract signature <hash> is not in the on-disk migration graph". That hash, shortened, is the contract the database is at, under the old hash rules.
- `prisma migration log` lists the migrations the database applied, oldest first, each with its directory name and the contracts it moved the database from and to, under the old hashes and shortened to their first 7 characters. It shows a Space column only when more than one space has run migrations on the database; without it, every row is the application's. Take the directory of the last application row whose second hash is the first 7 characters of the signature's.

If that directory is the application's last migration, the one whose `migration.json` has as its `to` the `storageHash` in the emitted `contract.json`, nothing is pending on the database and it is not behind. Sign it with the two lines at the top of this step, which sign the emitted contract, and not at that directory. On PostgreSQL, signing it at the directory gives the signature the wrong profile hash. The script gave each snapshot the profile hash of the capabilities that snapshot lists, which are your earlier release's, while step 4 wrote this release's list, and its profile hash, into the emitted contract. `prisma db verify` then fails with `CONTRACT.SIGNATURE_MISMATCH`, "Contract profileHash does not match contract signature", and `prisma db migrate` says "Already up to date" and leaves the signature as it is, because it has nothing to apply. When at least one migration is pending, `db migrate` applies it and writes the emitted contract's hashes into the signature, so the route ends with both hashes right.

To put right a database signed at a directory with nothing pending, run `prisma db sign --no-advance-ref` against it (with `--force` where the change policy permits only migrations). It signs the emitted contract and writes its profile hash into the signature. `prisma db verify` then passes.

If no application row ends at the signature's hash, the database was moved at some point by `prisma db update` or `prisma db sign`, and its ledger of applied migrations does not show the contract it is at. Do not guess a directory: `db sign` ignores tables and columns the contract does not have, so it accepts a migration the database has already moved past, and `db migrate` then runs migrations the database already has.

The route does not apply when an extension's migrations are pending on the database. Whatever contract you name for the application, `db sign` signs each extension at its newest contract, so that extension's pending migrations either make the signature fail or never run. To check after the upgrade that no extension is behind, look at each extension's rows in `prisma migration log`: the last one must end at the first 7 characters of the old hash that the script's output, under "Storage hashes (old -> new)", maps to the hash in `migrations/<extension>/refs/head.json`. Before the upgrade, `prisma migration status` lists the pending migrations of each space directly. Bring such a database, and one whose ledger does not show its contract, to the newest contract with the release you were on before the upgrade, as step 1 says, then sign it with the two lines above. A database whose change policy permits `db update`, such as a development database, can instead be brought to the newest contract with `prisma db update`, which does not run the migrations' data transforms.

#### If you skip signing

The database stays usable, but the commands that compare it with the project see a contract they do not know:

- `prisma db migrate` stops before it applies any migration, with `MIGRATION.SIGNATURE_NOT_IN_GRAPH` (on PostgreSQL it has first moved Prisma's own tables, as `prisma-tables-in-prisma-schema` describes): "The database is at a contract that is not in the migration graph". Its advice does not apply here; sign the database as this step says.
- `prisma migration status` warns with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`: "Database was updated outside the migration system".
- `prisma db verify` fails with `CONTRACT.SIGNATURE_MISMATCH`: "The database is signed with a different contract".
- At runtime, queries still run. A SQL client that is given a `log` option logs one `CONTRACT.SIGNATURE_MISMATCH` warning; a MongoDB client does not check the signature.

#### What `migration status` shows afterwards

After the upgrade, `prisma migration status` shows none of the migrations applied before it as applied. The database's ledger records each applied migration by its `migrationHash`, the ledger keeps the old values, and the script gave every migration a new one. `prisma migration log` likewise lists the earlier migrations with their old hashes. No command decides anything from the ledger: `db migrate` decides what to apply from the contract signature, which `db sign` moved to the new hash. The ledger is otherwise read only to explain a signature that is outside the migration graph, should that happen later. Migrations applied after the upgrade show as applied.
