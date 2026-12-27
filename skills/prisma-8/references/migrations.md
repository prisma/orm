
# Prisma 8 — Migration Authoring

> **Edit your data contract. Prisma 8 plans the migration. You fill in any data transforms.**

The three-step user model:

1. **You edit your data contract.** (`references/contract.md`)
2. **Prisma 8 plans the migration for you.** ← this skill
3. **If a data transform is needed, you edit `migration.ts` and self-emit.** ← this skill

Once the contract changes, you choose how the change reaches the database. This skill covers the two paths (`db update` and `migration plan` + `db migrate`), the migration-package contract, the `migration.ts` authoring API, and the failure modes you recover from without leaving the loop.

**Targets.** This reference covers migration authoring for **Postgres** and **Mongo**. The CLI reads the target from `prisma.config.ts` (set during `prisma orm init --target …`). Migration commands do not accept a `--target` flag — use a config scoped to the target you need. Where the targets differ, the examples below say so: in imports, factories, transaction behavior, and where each target keeps its contract signatures.

## When to Use

- User edited the contract and wants to apply the change to the DB.
- User wants to author a migration with a data transform.
- User wants to run pending migrations against a local DB.
- User hit `MIGRATION.HASH_MISMATCH`, `MIGRATION.UNFILLED_PLACEHOLDER`, or a partially-applied migration.
- User mentions: *migrate, migration, db push, db update, `prisma migrate dev`, `prisma migrate deploy`, drift, hash mismatch, data backfill*.
- A deploy or `db migrate` fails with `MIGRATION.SIGNATURE_NOT_IN_GRAPH` (older Composer releases: "no authored path"), or someone proposes resetting a database → *A database whose contract signature is not in the migration graph* below. For `MIGRATION.PATH_UNREACHABLE`, where the signature is in the graph but no migration reaches the target, plan from the signature to the target instead (`references/debug.md`).

## When Not to Use

- User wants to know what migrations *will run on deploy* / on merge, or to manage refs and invariants → `references/migration-review.md`.
- User is deciding where a plan should chain from, saw `from: (baseline)` unexpectedly, is setting up migrations for a deploy-first (Composer / CD-managed) project, or is retrofitting migrations onto an existing database → `references/migration-model.md`.
- User wants to edit the contract → `references/contract.md`.
- A deploy refused because someone changed the database by hand, or a migration on `main` whose result has to change → `references/deployed-migrations.md`.
- User wants a deeper read of a single structured error envelope → `references/debug.md`.

## Key Concepts

- **`db update` (quick path).** Reads the emitted contract, diffs against the live DB, applies the change. Optional `--dry-run` prints the plan without executing. Before an apply it asks what each operation that would lose data means, answered by `--delete <subject>` or `--rename <subject>:<new name>`, and whether each operation that would change who can read or write a model's data may run, answered by `--allow <Model>` (see *Answer the data-loss questions* below). **Writes no migration directory.** Operations needing data transforms are not handled by this path — `db update` excludes the `data` operation class entirely and short-circuits where a data transform would be required. It refuses `--convert` and `--backfill` (`MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE`) and prints the `migration plan` command to run instead. Use it on a database whose migration history does not need to be kept (a local, development, staging or preview database), shared or not. Never use it on a database that changes only through migrations, such as production: it leaves no migration behind. A database says which it is in its *change policy* (see *Policies: what a database says about how it may change* below); `db update` refuses one whose policy permits only migrations.
- **`migration plan` (formal path).** Reads the emitted contract, diffs it against a resolved origin — explicit `--from`, else the `db` ref, else the empty database; there is no "head of the graph" to chain from (see `references/migration-model.md`) — and writes a new migration package under `migrations/app/<YYYYMMDDTHHMM>_<snake_slug>/`. A plan that would lose data is written only once `--delete`, `--rename` or, for a type change, `--convert` says what each such operation means. The package's `migration.ts` contains `placeholder(...)` calls only where `--convert` or `--backfill` asked for a slot (see *Type changes and new required fields*).
- **The `app/` segment in migration paths is the consuming application's contract-space id.** Every migration *you* author lives under `migrations/app/`. Extensions your contract depends on get their own sibling directories (`migrations/<extension-space-id>/`) — those are managed by the extension package and you don't write into them. The `app/` segment lands automatically the first time you run `migration plan` / `db init` against an app-level config.
- **Migration package files** (inside each `migrations/app/<dir>/`):
  - `migration.json` — manifest (metadata + `migrationHash`).
  - `ops.json` — canonical operation list. Content-addressed; `migrationHash` is computed over this.
  - `migration.ts` — TypeScript authoring source, **framework-rendered** by `migration plan` (or `migration new`). You edit specific holes in it (see *Fill a placeholder* below) and re-emit `ops.json` / `migration.json` by running it.
- **Contract snapshots.** `migration.ts` imports its bookend contracts from the shared, content-addressed store at `migrations/snapshots/<hex>/contract.json` + `contract.d.ts` (`<hex>` is the contract's 64-hex storage hash) — not from files inside the migration package.
- **Self-emit.** Running `node <package dir>/migration.ts` regenerates `ops.json` and `migration.json` from the (possibly edited) TS source. This is the only supported way to update an existing migration package after edits. `<package dir>` is the directory `migration plan` or `migration new` printed; it sits under the config's `migrations.dir` (by default `migrations/app/<dir>`), so the path depends on that setting. The command works from any directory. Without `--config`, the file uses the config whose migrations directory holds it: the nearest `prisma.config.ts` above it, else the one in the working directory; if neither does, it fails with `CLI.MIGRATION_CONFIG_NOT_FOUND`. If you gave the CLI `--config`, pass the same `--config <path>` to the file.
- **`migration.ts` shape.** Framework-rendered. A class `M extends Migration<Start, End>` (from `@prisma/orm-postgres/migration` on Postgres, `@prisma/orm-mongo/migration` on Mongo — see the framing block below) that assigns the two snapshot imports to `startContractJson` / `endContractJson` (`Start` is `never` and there is no `startContractJson` on a baseline) and has an `operations` getter returning an array of operation values. **On Postgres the operation factories are methods on the base class** (`this.addColumn({...})`, `this.setNotNull({...})`, `this.dataTransform(...)`) taking one options object; free helpers like `col(...)` build the column descriptors they take. **On Mongo they are free factories** (`createIndex(...)`, `dataTransform(...)`) imported beside `Migration`. The file ends with `MigrationCLI.run(import.meta.url, M)` so executing it self-emits.
- **`placeholder(slot)`.** A sentinel the planner emits into the rendered `migration.ts` (from the same `.../migration` import as `Migration`) wherever a data transform is needed. Calling `placeholder(...)` at emit time throws `MIGRATION.UNFILLED_PLACEHOLDER` with `meta.slot` naming the hole. The user replaces the `() => placeholder(...)` arrow with a real query-plan closure (Postgres) or fills `dataTransform({ check, run })` sources (Mongo — see *Fill a placeholder*), then self-emits.
- **`this.dataTransform(this.endContract, name, { check, run })`.** The Postgres data-transform factory. `check` is a rowset query whose presence-of-any-row signals "work remains"; `run` is one or more mutation queries that perform the backfill. Both are lazy closures returning query plans built with the SQL query builder over the end contract. `this.endContract` is the deserialized contract view the `Migration` base class builds from `endContractJson` (and the planner renders `this.endContract` as the first argument). The runner wraps `check` as `EXISTS(...)` for precheck and `NOT EXISTS(...)` for postcheck, so the same closure asserts both "there is work" and "the work is done".
- **`placeholderPaths`.** A field on the JSON result of `migration plan`, present when a package was written with unfilled placeholders: it lists those package directories. `db migrate` will throw `MIGRATION.UNFILLED_PLACEHOLDER` until you edit each `migration.ts` and self-emit.
- **`migrationHash`.** Content-addressed identity of a migration package. `MIGRATION.HASH_MISMATCH` fires when the stored hash in `migration.json` disagrees with the hash recomputed from that file's other fields (except `formatVersion`) and `ops.json`: one of those two files was edited by hand or only partly written since the last emit. The hash does not cover `migration.ts`, so editing that file without self-emitting raises no error; `db migrate` runs the old `ops.json`.
- **Contract signature.** Records "this database is at contract hash X for space Y". **Postgres:** a row in `prisma.signatures`. **Mongo:** a document in the `prisma_signatures` collection (keyed by space). Prisma's own records on MongoDB are the collections `prisma_signatures`, `prisma_config` and `prisma_ledger`; a project's contract may not declare a collection of those names or `_prisma_migrations`, and `migration plan` refuses one that does. A run advances the signature once schema verification passes for that space; on MongoDB it also advances it after each migration before the last, without that check. `db sign` writes the signature from the current contract hash, but only after a schema-verification pass succeeds (it will not sign a database whose live schema disagrees with the contract).
- **Apply atomicity.** **Postgres:** one `db migrate` run is one transaction — the runner issues a single `BEGIN`, applies every pending migration for every contract space, then one `COMMIT`; any failure issues `ROLLBACK` for the whole run, so the signature stays where it was before the command. **MySQL:** every DDL statement commits as it runs, so a failure leaves the operations before it applied; each contract space's signature is written only after its schema check passes. **Mongo:** DDL ops (`createCollection`, `createIndex`, `collMod`, `setValidation`, …) are not wrapped in a multi-document transaction; the runner records each migration, in the ledger and the signature, as soon as its operations have run, and verifies the live schema against the destination contract before it records the last one. So a run that stops leaves the migrations before the one that stopped recorded, and the operations that one already ran applied; the next `db migrate` starts at that migration (see *Recover from a partially-applied migration*).
- **Changed foreign key actions and primary keys (Postgres).** A changed `onDelete`/`onUpdate` plans a drop and an add of the foreign key. A moved or removed primary key plans a drop (and an add), and the foreign keys that reference the old key are dropped first and added back after it. These ask no data-loss question.
- **Policies.** A database records how it may be changed (**Postgres:** in the one row of `prisma.config`; **SQLite, MySQL and MariaDB:** in the one row of `prisma_config`; **Mongo:** in the one document of the `prisma_config` collection): its *change policy* (`migrate`, `reconcile` or both; `reconcile` is what `db init`, `db update` and `db sign` do) and its *data protection policy* (`dataLoss` and `accessWidening`, each `forbidden`, `with-consent` or `permitted`). Every command that changes a database obeys both, except that `db init` checks only the change policy, because it only adds to the schema and loses no data. A ref declares the policies its database should have in a `policies` field. See *Policies: what a database says about how it may change* below.
- **Ledger contracts (`db.ledgerContracts`).** On **Postgres**, each migration a command applies has its destination contract, the contract behind the ledger's hash for it, stored in its own table, `prisma.contract`, keyed by storage hash, so a contract many ledger entries reach is stored once; it is written just before the migration's ledger row, and Prisma Studio and the Console read it to show what each migration changed. **SQLite, MySQL, MariaDB and Mongo** store none. `db.ledgerContracts` in `prisma.config.ts`, beside `db.connection`, controls it:
  - Unset: stored where the target can; of Prisma's targets only PostgreSQL has a contract store. On PostgreSQL, a migration on the run's path whose snapshot under `migrations/snapshots/` is malformed (not JSON, the JSON `null`, or not matching its hash) gets the warning `MIGRATION.SNAPSHOT_UNRECORDED`, found before the migrations run: if the run applies that migration, the database records no contract for it, unless it already holds one for the same contract, for example from an earlier migration that reached it. A successful run carries the warning on its result, a failed one on its error. A migration whose snapshot is missing is applied without its contract and without a warning. SQLite, MySQL, MariaDB and MongoDB store no contracts, so they apply every migration without a warning.
  - `false`: none stored, and no warning. Migrations apply as usual. A project with many large models may choose this to keep the rows out of its database.
  - `true`: every one stored. On a target that cannot store contracts, `db init`, `db update` and `db migrate`, the dry runs of the first two, and `db migrate --dry-run` refuse with `MIGRATION.CONTRACT_STORE_UNSUPPORTED` before they read or change the database. On Postgres, a migration whose snapshot is missing or malformed (not JSON, the JSON `null`, or not matching its hash) makes the run refuse with `MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE` before it applies any of the project's migrations.
  - `db sign` stores nothing, whatever the setting. A program that drives the control client passes `ledgerContracts` to `dbInit`, `dbUpdate`, `migrate` and `bringPrismaContractSpaceUpToDate`, and reads a stored contract with `readContract(storageHash)`.
- **Operation classes.** Every operation declares an `operationClass`: `additive`, `widening`, `data`, or `destructive`. `additive` adds structure and leaves existing structure and data as they are. `widening` changes existing structure without losing data; an operation that cannot keep every value fails instead, so a tightened constraint such as `SET NOT NULL` is widening. `destructive` can lose rows or values: dropping a table or column, or a type change that can change values. `data` reads and writes rows as its author wrote them, such as a backfill or a type conversion; a `dataTransform` is always `data`. Each operation factory sets its own class (`this.alterColumnType` is `data` with `using` and `destructive` without it, unless you pass `operationClass`). A `rawSql` step you write takes the class of the factory that would express it, or the class the definitions above give. The CLI surfaces these in the plan preview and in JSON output. There is no `long-running` class and the framework does not emit `CREATE INDEX CONCURRENTLY` — operations stay transactional.

## `migration.ts` is framework-rendered, not hand-authored

Files under `migrations/<space-id>/<timestamp>/migration.ts` (for your own app, `<space-id>` is always `app/`) are **rendered for you** by the framework — `prisma migration plan` writes a populated package whenever the contract changes, and `prisma migration new` writes an empty scaffold when you want to author operations directly. You do not write these files from scratch. You edit specific holes the framework leaves behind — chiefly replacing `placeholder("<slot>")` sentinels (Postgres) or filling `dataTransform({ check, run })` pipeline slots (Mongo) — then self-emit.

**Postgres** rendered imports point at `@prisma/orm-postgres/migration` (or `@prisma/orm-sqlite/migration` for SQLite projects): one line carrying `Migration`, `MigrationCLI`, `col`, `placeholder`, `rawSql`, `sql` when the file writes a `sql` value, and any other free helper the operations need.

**Mongo** rendered imports point at one module too, `@prisma/orm-mongo/migration`, which carries `Migration`, `MigrationCLI`, `placeholder`, the operation factories (`createIndex`, `dataTransform`, …), and `rawAggregate` and `rawUpdateMany` for the queries of a data transform. BSON classes such as `ObjectId` come from `@prisma/orm-mongo/bson`. An older file may import from `@prisma/orm-mongo/target/migration`, which exports the same names; leave that line as it is.

Treat the rendered import lines as framework-managed on both targets:

- Leave them where they are. Don't rewrite them to a different path; the framework's renderer is the authoritative shape. Self-emitting writes only `ops.json` and `migration.json`, so it neither reverts nor repairs a path you changed.
- If you need an additional migration helper symbol, **add it to the existing rendered import line** rather than rewriting its path or importing migration helpers from another subpath. (Data-transform query builders and raw command classes use their own imports alongside it: `@prisma/orm-postgres/runtime` and `@prisma/orm-postgres/static` on Postgres, `@prisma/orm-mongo/query-ast/execution` on Mongo.)
- The "user code imports only from `@prisma/orm-<target>`" convention applies to *your* own modules (queries, runtime setup, contract authoring). The framework-rendered `migration.ts` scaffold is the framework's surface, not yours; the rule is suspended for that one file.

## Diagnostic codes you route on

| Code | Source | Move |
|---|---|---|
| `MIGRATION.UNFILLED_PLACEHOLDER` | Throwing `placeholder(...)` at emit time | Open `migration.ts`, replace the `placeholder("<slot>")` call named by `meta.slot` with the real query closure, self-emit. |
| `MIGRATION.FILE_MISSING` | Reading a migration package | `migration.ts`, `migration.json`, or `ops.json` is absent. Recover from version control, re-emit via `migration.ts`, or run `prisma migration new` for a fresh one. |
| `MIGRATION.INVALID_DEFAULT_EXPORT` | Loading `migration.ts` | The file's default export is not a `Migration` subclass or factory function. Restore the planner-emitted scaffold from version control or re-run `migration plan` for a clean package. |
| `MIGRATION.DATA_TRANSFORM_CONTRACT_MISMATCH` | Building a data-transform query plan | The query plan's `storageHash` differs from the contract passed to `this.dataTransform(...)`. Build the queries with `postgres({ contract: contractFromJson<End>(endContract) }).sql` and keep `this.endContract` as the first argument of `this.dataTransform`. |
| `MIGRATION.INVALID_OPERATION_ENTRY` | Running `migration.ts`, `db migrate`, or planning on MongoDB | On running `migration.ts`, an operation is not one Prisma can write, and the message says why. On MongoDB it is often a value `ops.json` cannot store; see *Dates, ObjectIds and other BSON values* below. `migration plan`, `db init` and `db update` raise it for a field of a MongoDB contract stored under a name such as `$date`: give the field another stored name in the contract. On `db migrate`, an operation is not in a format this release reads: `… must be removed` can mean that a newer Prisma wrote it, so check whether everyone is on the same release. |
| `MIGRATION.HASH_MISMATCH` *Migration package is corrupt* | `db migrate` (or any read of the package) | `ops.json` / `migration.json` were edited by hand or only partly written. On MongoDB, Prisma 8.0.1 or earlier also wrote such a package when `migration.ts` held a date, an ObjectId or some other BSON values; `db migrate` then stops with `MIGRATION.CONTRACT_SPACE_VIOLATION` and `does not match computed hash`. If a database has applied the migration, restore the package from version control. Otherwise run `node <package dir>/migration.ts` to re-emit, then re-run `db migrate`. |
| `CLI.CONSENT_REQUIRED` | `migration plan` / `db update` run with nobody to answer (`--no-interactive`, CI, `--yes`) | The plan would lose data or (on `db update`) widen access. `meta.unanswered` and `nextActions` list each question with the flags that answer it: `--delete <subject>`, `--rename <subject>:<new name>`, `--allow <Model>`. Re-run with the ones you mean. `--confirm` and `--yes` answer none of them. |
| `CLI.CONSENT_UNUSED` | `migration plan` / `db update` | Every question was answered, and a `--delete` or `--allow` was left over: a typo, a subject the plan does not touch, or a `--confirm` (which consents to nothing). Fix or drop the flag. A typo next to a question nobody answered is reported as `CLI.CONSENT_REQUIRED` instead, which names the flag that matched nothing. On `db update --dry-run` the same mistake is `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION`. |
| `MIGRATION.VARIANT_ROWS_NOT_MOVED` (warning), then `MIGRATION.PRECHECK_FAILED` with `meta.variantRowsNotMoved` | `migration plan` / `db update` when a variant gains or loses a table of its own; `db migrate` / `db update` when the database holds rows of it | The plan does not move the variant's rows. Write the move by hand as *A variant that gains or loses a table of its own* says; with no rows of the variant, apply as planned. |
| `MIGRATION.STATEMENT_DID_NOT_RESOLVE_LOSS` | A rename typed at the data-loss prompt | The plan was made again with the rename and still loses the subject's data. Answer with `delete`, or give a rename whose old name is the subject. |
| `CONTRACT.SIGNATURE_MISMATCH` | `db verify` (finding, exit 4) | The contract signature disagrees with the contract hash (**Postgres:** `prisma.signatures`; **Mongo:** the `prisma_signatures` collection). The DB is at a different contract version than the code thinks. Either run a migration forward, or — if the DB is correct and the signature is stale after a manual fix-up — run `db sign`. |
| `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` | `db verify`, `migration status`, `migration log`, dry runs; the client's first query (a warning, only when the client is given a `log`) | The Prisma contract space, which holds the records Prisma keeps for itself in the database, is behind the installed release, for example in a database a release candidate set up (on Postgres its tables are in `prisma_contract`; on MongoDB its records are in the `_prisma_migrations` collection), or one where a command of this release that changes the database was interrupted. Run the command the project already uses to change its database: `prisma db migrate` with migrations, `prisma db update` with `db update`, or `prisma db sign` if it only signs. Each brings the space up to date before its usual work, and finishes a migration of the space that stopped part way. Then run the read again. Once a command of this release has started to change a database, even if it failed, do not run a release candidate against it again. Act on the code; the `why` only describes what was found. |
| `MIGRATION.CONTRACT_STORE_UNSUPPORTED` | `db init`, `db update` (dry runs included), `db migrate` and `db migrate --dry-run`, with `db.ledgerContracts: true` | The target cannot store contracts in the database; only Postgres can. Nothing was changed. Remove `db.ledgerContracts` from `prisma.config.ts`, or set it to `false`. Do not switch targets to satisfy it. |
| `MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE` | `db migrate` (and, for an extension's migration, `db init` and `db update`) with `db.ledgerContracts: true` | A migration's contract snapshot is missing or malformed, so its contract cannot be stored; `meta.spaceId` and `meta.dirName` name the migration, and `meta.path` the snapshot's file (or where it was expected). None of the project's migrations was applied. For an extension's migration (`meta.spaceId` is not `app`) whose snapshot is missing (no `meta.reason`), run `prisma contract emit`, which writes the snapshots the installed extension ships where none exists. For one whose snapshot is present but malformed, restore it from version control, or delete the folder that holds `meta.path` and run `prisma contract emit`. For an application migration, restore the snapshot from version control. If the person wants the migration applied without its stored contract, run once with `db.ledgerContracts` set to `false`, then put the setting back. |
| `MIGRATION.INSTALLED_SPACE_UNREACHABLE` | `db init`, `db update`, `db migrate`, `db sign`, `db verify` | The Prisma contract space is at a contract this release cannot follow: `meta.reason` is `laterMajor` when a later major version of Prisma changed it, `unknownContract` when a release of another major version or a change by hand did. Use the release that last changed the database, or a newer one. Do not edit its tables by hand. |
| `CONTRACT.SIGNATURE_MISSING` | `db verify` (finding, exit 4), runtime startup (warning) | The DB has no signature yet. Run `prisma db init --db <url>` to baseline an empty database, `db update --db <url>` to apply the current contract directly, or `db sign --db <url>` if the schema already matches the contract. |
| `MIGRATION.STATEMENT_INVALID` | `migration plan` / `db update` with `--rename` | The statement is malformed, mixes a model and a field, renames something to itself, swaps two names, or repeats a name. The error's next step is the statement to type instead; use it. |
| `MIGRATION.STATEMENT_UNRESOLVED` | `migration plan` / `db update` with `--rename` | A name is not where a rename needs it. The error lists the names it found and says what to type: the statement the right way round, the order that works, or to leave out a rename that has already happened. |
| `MIGRATION.CHANGE_POLICY_FORBIDS` | `db init`, `db update`, `db sign`, `db migrate` | The database's change policy does not include what the command does (`meta.change` lists what it permits). When `db init`, `db update` or `db sign` is refused, the database changes only through migrations: follow its advice, which says to apply the migrations on disk that already lead to the target with `db migrate`, or to author one (with `migration plan`, or with `migration new` when the database is already at the target and lacks only invariants) and apply it with `db migrate`. Do not look for a way round the policy. |
| `MIGRATION.POLICY_MISMATCH` | `db migrate --to <ref>`, `db update --to <ref>`, a Composer deploy | The ref declares a policy that differs from the database's (`why` names each setting with both values). Nothing runs while they differ. The error says to report the difference to whoever owns the database: tell the user; do not change the ref's or the database's policies to make them match, and never suggest that anyone does. See *Policies* below. |
| `MIGRATION.STATEMENT_ORIGIN_UNKNOWN` | `db update --rename` | `db update` has no snapshot of the contract the database is at. Follow the error's steps: emit that contract, run `db update --advance-ref <name> --dry-run` and check it plans no operations, then run it without `--dry-run` to store its snapshot, then emit the new contract and run the rename. Do not drop the statements to get past it: without them the plan drops the renamed table with its rows. |

## Decision — which path do you take?

| Situation | Path | Why |
|---|---|---|
| Moving a database whose history does not need to be kept (local, development, staging, preview) to the contract | `db update` | Fast, no migration files. Works whether or not the database is shared. |
| A change other developers or environments will receive | `migration plan` + `db migrate` | Replayable, reviewable, content-hashed. |
| A database that changes only through migrations, such as production | `migration plan` + `db migrate` | It must run a reviewed, hashed migration. |
| A deploy says there is no migration path, or `MIGRATION.SIGNATURE_NOT_IN_GRAPH` | See *A database whose contract signature is not in the migration graph* | Never reset the database. |
| Adding a column that needs a backfill | `migration plan --backfill Model.field` (writes `placeholder`), edit `migration.ts`, self-emit, then `db migrate` | `db update` does not author data transforms; the formal path does. Without `--backfill`, existing rows get a temporary value. |
| Changing a field's type so values may not survive | `migration plan --convert Model.field`, fill `using`, self-emit, `db migrate` | Or `--delete Model.field` to let the database cast; the cast may cut or round values (Postgres cuts a longer text to a shorter `varchar`), and a value it cannot cast fails the apply. |
| Recovering from drift (DB diverged from contract) | `db sign` after manual fix, *or* `migration plan` if Prisma 8 can plan the fix | Depends on which side is right. See *Recover from drift* below. |

## Dev → ship transition (the `db` ref pattern)

Example — iterate locally with `db update`, then publish the first real migration:

```bash
pnpm prisma db init
pnpm prisma contract emit && pnpm prisma db update
pnpm prisma contract emit && pnpm prisma migration plan --name add_feature
pnpm prisma db migrate
pnpm prisma db verify
```

Every command here reaches the database through `db.connection` in `prisma.config.ts`, which is what lets `db init`, `db update` and `db migrate` keep the `db` ref current. On PostgreSQL, `db.connection` is a url, or `{ url, password }` with a url that has no password, where `password` is a string or a function that returns one or a promise of one, such as a short-lived IAM token.

The `db` ref is a named pointer at `migrations/app/refs/db.json` — just `{ hash, invariants }`. It records which contract hash the project's dev database has been brought up to — the offline planner's stand-in for "where is my local DB?" without opening a connection at plan time. The contract it names resolves through the shared content-addressed store at `migrations/snapshots/<hex>/contract.json` by that hash, the same store every migration graph node resolves through.

**What `db init` / `db update` / `db migrate` / `db sign` write.** After a successful run, `db init`, `db update` and `db migrate` write-if-absent the contract the database is now at into the snapshot store, then write a ref's pointer:

| Situation | Ref written |
| --- | --- |
| Connection from `prisma.config.ts` (no `--db`), CI not detected | `db` |
| Connection from the config, CI detected | None; the run reports `MIGRATION.REF_NOT_ADVANCED_IN_CI` |
| `--db <url>` | None: reconciling a different database is not checkpointing this project's dev state |
| `--advance-ref <name>` | `<name>`, also with `--db` and in CI, except for a `db migrate` that ends at the empty contract, which is refused before applying with `MIGRATION.REF_TARGET_EMPTY` |
| `--no-advance-ref` | None, and no notice |

- **CI.** Unless the `CI` environment variable is `false`, which turns detection off whatever else is set, the CLI detects CI when `CI` is set or when a variable that CI services set is present, such as `BUILD_NUMBER`, `BUILD_ID` or `GITHUB_ACTIONS`. Pipelines that read their URL through the config therefore write no ref. On a developer's machine, a variable in the shell, or in a `.env` file that `prisma.config.ts` loads (for example with `import 'dotenv/config'`), can turn advancement off. When CI is the only reason, the run prints one line, `Ref db not advanced because CI was detected. Silence this notice with --no-advance-ref.`; a pipeline silences it with `--no-advance-ref`, and on a development machine you unset the variable or set `CI=false`, or run the command again with `--advance-ref db` (for `db update`, without its statements).
- **The empty contract.** A `db migrate` that brings the database to the empty contract leaves `db` unchanged, because a ref cannot name it. When a `db` ref exists and the run passes neither `--db` nor `--no-advance-ref`, it warns with `MIGRATION.REF_NOT_ADVANCED_TO_EMPTY`, naming the hash `db` still holds (with either flag the ref is left unchanged and there is no warning); when that database is your development database, remove the stale ref with `migration ref delete db`.
- **A ref that cannot be written**, for example on a read-only filesystem, is a warning (`MIGRATION.REF_NOT_WRITTEN`) and the command still exits 0, since the database has already changed. Its next action is the command the warning prints: `migration ref set` when the snapshot store holds the contract for that hash and a migration on disk ends at it, and otherwise the run's command with `--advance-ref <name>` and without its statements (`--rename`, `--delete`, `--allow`), which applies nothing if the contract has not changed since, and which writes both.
- **Snapshots in CI.** In CI, `db init` and `db update` also store no snapshot of the contract they applied, so a pipeline that later runs `db update --rename` passes `--advance-ref <name>` on the earlier run.
- **`db sign`** also advances the `db` ref after a successful signature, writing the signed contract into the snapshot store first. `--advance-ref <name>` overrides the name, and `--db` does **not** suppress it — sign never mutates the schema, and adoption is normally done against the real database via `--db`. The only opt-out is `--no-advance-ref`, which signs without writing any ref or snapshot — what a CI or deployment pipeline, or a dev checkout re-signing a production database, usually wants.

The on-disk layout is just the pointer:

```text
migrations/app/refs/
└── db.json                 # { "formatVersion": 1, "hash": "<hex>", "invariants": [] }
```

**First `migration plan` after dev iteration.** `migration plan` defaults `--from` to the `db` ref (and, when no `db` ref exists at all, falls back to planning from an empty database only while the migration graph is empty — the human output then adds a muted notice beneath the summary, `No db ref set — planning from an empty database. Run db init, db update, or db sign if a database already exists.`, and the JSON document carries `fromDefaulted: true`; over a non-empty graph there is no fallback: the command refuses with `MIGRATION.PLAN_ORIGIN_UNKNOWN`; see `references/migration-model.md` § *The trap*). When the on-disk migration graph is still **empty** and the `db` ref points at a non-null hash with a store entry (typical after one or more `db update` cycles), the planner emits **two** bundles instead of one:

1. Baseline: `null → from-hash` (introduces `from-hash` as a graph node)
2. Delta: `from-hash → current_contract`

Both land on disk in one invocation — expect two new directories in `git status`. `db migrate` then finds a path through the baseline and applies the delta. This closes the dev → ship trap where a single-bundle plan referenced a hash that was not yet a graph node and produced an unapplyable migration (`MIGRATION.PATH_UNREACHABLE` at apply time).

**The `db` ref points at a contract that is not in the migration graph.** After the graph is **non-empty**, the `db` ref can point at a contract no migration ends at: `db update` moved it while you iterated without planning migrations, `db.json` (tracked in git) came from another branch or a teammate, or the migration that ended there was removed. The next `migration plan` or `migration new` without `--from` refuses with `MIGRATION.HASH_NOT_IN_GRAPH`, saying that the `db` ref points at a contract that is not present in your migration graph. The fix is the same whatever the cause: write the migration from the end of your migration graph to the emitted contract, then, when the `db` ref was at another contract, run `db update` so the development database and the `db` ref reach it. The error prints the exact commands, with the real migration directory name and the flags you gave, except `--to`, since the plan goes to the emitted contract:

```bash
pnpm prisma migration plan --from <migration-dir> --name my_change   # or migration new --from <migration-dir>
# only when the error prints it (the plan's own next action then says db update too):
pnpm prisma db update --advance-ref db
```

The plan goes to the emitted contract, not to the ref's contract, so a contract an earlier `db update` passed through never enters the history you ship. When the graph has several ends, the error prints one command per end: pick the end this branch builds on. A ref other than `db` (`--from staging`) names the contract its environment's deploy migrates to next, which is not proof the database is there. The error prints `migration plan --from <migration-dir> --to staging --name=staging`, which records that contract in the migration graph so a deploy to `staging` can find a path to it, and then your command again.

If the `db` ref's pointer is itself missing and the hash isn't a graph node either (`MIGRATION.SNAPSHOT_MISSING`), create it with `migration ref set db <hash>` or advance it with `db update --advance-ref db`.

**After `db init`, `db update` or `db migrate` with `--db`, with `--no-advance-ref` or in CI.** The live contract signature advances and the `db` ref does not. The `db` ref records where development plans start, so move it only for your development database, never for a deployment database. On the development database, run it again with `--advance-ref db`, without `--no-advance-ref` and without the statements of a `db update` (`--rename`, `--delete`, `--allow`), which would fail now that they are applied: it applies nothing if the contract has not changed since, and moves the ref to the contract the database is at. If that run ended at the empty contract (`--to @empty`, or a rollback of the first migration with `--to <first-migration-dir>^`), no ref can name it and `--advance-ref db` is refused with `MIGRATION.REF_TARGET_EMPTY`; remove the stale ref with `migration ref delete db` instead.

**When to switch paths.** Use `db update` while the schema is in flux, on a database whose migration history does not need to be kept (a local, development, staging or preview database). Switch to `migration plan` + `db migrate` when the change needs a reviewable, replayable migration — typically before opening a PR, and always for a database that changes only through migrations, such as production. The `db` ref bridges the two: it captures dev iteration state on disk so the first formal plan knows where you left off.

**Graph-node rule (plan time).** Any hash used as a `from` end — explicit `--from`, default `db` ref, or ref name — must already be a node in the on-disk migration graph once the graph is non-empty. The auto-baseline two-bundle emission is the one exception: it applies only on an **empty** graph with a non-null ref-resolved `from` and an available store entry. If the ref's pointer is missing and the hash isn't a graph node either, plan refuses with `MIGRATION.SNAPSHOT_MISSING` instead.

**Apply-time complement.** `db migrate` reads the live signatures before it runs any of the application's migrations. For the application space, and for an extension space that ships migrations, a signed contract hash that is not a node of the space's migration graph makes it refuse with `MIGRATION.SIGNATURE_NOT_IN_GRAPH` before any of the application's migrations run. Prisma's own tables may already have been brought up to date by then. This catches drift the offline planner cannot see: for example, a migration the database applied whose directory was later deleted from `migrations/app/`.

An extension space that ships no migrations is not checked this way. What `db migrate` does with one depends on the extension; read the error it prints for that space.

`migration status` also warns about a signature outside the graph, with the same explanation and advice, but it decides when to warn by its own check, so the two do not always flag the same databases. See `references/migration-review.md` for the full diagnostic catalog.

`db` is a **default ref name**, not a reserved one. The framework overwrites it on the next dev cycle; you may `migration ref set db <hash>` explicitly and accept that a subsequent `db init`, `db update` or `db migrate` replaces it when its connection comes from the config outside CI.

Canonical detail: [Migration System § Contract resolution through the snapshot store](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/subsystems/7.%20Migration%20System.md#contract-resolution-through-the-snapshot-store), [§ `migration plan`](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/subsystems/7.%20Migration%20System.md#migration-plan), [§ Recovery affordances](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/subsystems/7.%20Migration%20System.md#recovery-affordances), [ADR 218 — Refs with paired contract snapshots and universal graph-node invariant](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md) (TML-2629, its paired-snapshot part superseded — see the ADR's Status note), and [ADR 240 — Contract snapshots live in a content-addressed store](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md).

## Workflow — `db update` (quick path)

The concept: `db update` resolves the destination (`emitted contract`) against the live DB and applies the difference. Preview with `--dry-run`, which asks nothing and lists the questions an apply would ask under `dataLoss` and `accessChanges`. An apply that would lose data or change access asks first (see *Answer the data-loss questions*). The path excludes operations of the `data` class entirely — if the diff requires a data transform, `db update` fails with a planning error and you switch to `migration plan` to author the transform.

Run after a contract edit:

```bash
pnpm prisma contract emit
# Postgres: --db postgresql://...
# Mongo:    --db mongodb://...  (dev scaffolds often need ?replicaSet=rs0)
pnpm prisma db update --db $DATABASE_URL --dry-run
pnpm prisma db update --db $DATABASE_URL
```

`db update` already verifies schema and advances the contract signature on success — a follow-up `db verify` is redundant on the happy path. Use `db verify` only when you need a standalone diagnostic (see *Verify contract vs DB*).

Inspect the JSON output to drive the next move:

```bash
pnpm prisma db update --db $DATABASE_URL --json
```

The JSON contains `plan.operations[]` with each `operationClass`, plus (in apply mode) `execution.operationsExecuted` and the post-apply `signature.storageHash`. If the command was refused because nobody answered its questions, the error is `CLI.CONSENT_REQUIRED`, and its `meta.unanswered[]` lists each subject with the flags that answer it.

## Workflow — `migration plan` + `db migrate` (formal path)

The concept: `migration plan` writes a new migration package on disk. If the planner needed any data transforms, the package is *pending* — `migration.ts` holds `placeholder(...)` calls until you fill them in. `db migrate` runs every pending package in graph order — on Postgres inside one transaction for the whole run; on Mongo one migration at a time, each recorded when it has finished (see *Apply atomicity* above).

Plan a change:

```bash
pnpm prisma contract emit
pnpm prisma migration plan --name <snake_slug>
```

Read the result. The JSON shape exposes the queryable signals:

- `path` — the path of the new package (e.g. `migrations/app/20260515T1200_add_user_email`).
- `placeholderPaths` — present, listing the package directories, when a `migration.ts` still contains `placeholder(...)` calls.
- `operations[].operationClass` — for spotting `destructive` and `data` ops.
- `preview.statements[].body` — the statements, as the database runs them, each with its `language`.

Inspect the package (the `<target>` positional is required — a directory name, hash or hash prefix, ref, or path):

```bash
pnpm prisma migration show <dirName-or-migrationHash-prefix>
pnpm prisma migration show migrations/app/20260515T1200_add_user_email
```

`migration show` displays a single migration package. To see the ordered list of migrations that would run — across all contract spaces — use `db migrate --dry-run`:

```bash
pnpm prisma db migrate --dry-run --db $DATABASE_URL
pnpm prisma db migrate --dry-run --to <ref> --db $DATABASE_URL
```

`db migrate --dry-run` reads the database and starts where it is, as `db migrate` would; it never writes to the database or the migration graph, and takes none of the locks `db migrate` takes, so a role that may only read Prisma's own tables (on PostgreSQL, the schema `prisma`) can run it. It has no `--from`: there is no preview without the database it is for. Use it before applying to confirm the execution order.

Fill in any data transforms (see *Fill a placeholder*), self-emit if you edited `migration.ts`, then:

```bash
pnpm prisma db migrate
```

On the database `prisma.config.ts` connects to, when the CLI does not detect CI, `db migrate` also moves the `db` ref to the contract it applied, so the next `migration plan` starts there. Against another database, pass `--db <url>`; that run leaves the `db` ref alone.

`db migrate` runs without prompting: the data-loss questions were answered when `migration plan` wrote the package. Review `destructive` and `data` operations in the plan output or in `migration show` *before* applying.

## Workflow — Fill a placeholder

The concept: the planner can detect *that* a data transform is needed but not *what* it should do. It writes a typed scaffold and stops; you fill the transform, then self-emit.

### Postgres

`--backfill` asks the planner for a data transform it cannot write itself, for example to fill a new required column `name` on a table with rows: `pnpm prisma migration plan --name add_user_name --backfill User.name`. Without the flag the rows get a temporary value instead. Each slot is named by the field and the part to fill, `User.name:check` and `User.name:run`. You fill `check` and `run` closures with real query plans built with the SQL query builder over the end contract.

The scaffold the planner emits looks like:

```typescript
// migrations/app/20260515T1200_add_user_name/migration.ts
import { col, Migration, MigrationCLI, placeholder } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/93f07d1b…c9e1e5a2/contract';
import endContract from '../../snapshots/93f07d1b…c9e1e5a2/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f62a4154…d07dddc/contract';
import startContract from '../../snapshots/f62a4154…d07dddc/contract.json' with { type: 'json' };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'user',
        column: col('name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.dataTransform(this.endContract, 'backfill-user-name', {
        backfillsColumn: { schema: 'public', table: 'user', column: 'name' },
        check: () => placeholder('User.name:check'),
        run: () => placeholder('User.name:run'),
      }),
      this.setNotNull({ schema: 'public', table: 'user', column: 'name' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
```

(`examples/prisma-8-demo/migrations/app/20260810T1108_add_post_engagement_counters/migration.ts` is a committed rendered package to compare against.)

Replace both `placeholder(...)` calls with query-plan closures built with the SQL query builder. The `check` closure must return a **rowset query whose presence of any row signals "work remains"** — conventionally `<table>.select('id').where(<violation predicate>).limit(1)`. Scalar/aggregate shapes (`count(*)`, `bool_and(...)`) silently break the contract: the runner wraps `check` twice (`EXISTS(...)` for precheck, `NOT EXISTS(...)` for postcheck), and a query that always returns one row makes `EXISTS` always true and `NOT EXISTS` always false.

Build the query builder over the end contract; a plan whose `storageHash` differs from the end contract's raises `MIGRATION.DATA_TRANSFORM_CONTRACT_MISMATCH`. The cheapest way to get a typed SQL builder over the end contract is the database package itself: `postgres({ contract: contractFromJson<End>(endContract) })` connects lazily, so constructing it inside `migration.ts` opens no connection, and its `sql` is the builder. If the end contract has a column of an extension type such as `cube.Cube`, pass that pack's runtime too, `extensions: [cube]` from `@prisma/orm-postgres-contrib/cube/runtime`; without it the call throws while `migration.ts` loads. The filled-in shape keeps `this.dataTransform(this.endContract, ...)` and the rest of the rendered operation list (including `this.setNotNull({...})`) as rendered, replacing only the two `placeholder(...)` arrows:

```typescript
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract as End } from '../../snapshots/93f07d1b…c9e1e5a2/contract';
import endContract from '../../snapshots/93f07d1b…c9e1e5a2/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f62a4154…d07dddc/contract';
import startContract from '../../snapshots/f62a4154…d07dddc/contract.json' with { type: 'json' };

const { sql: db } = postgres({ contract: contractFromJson<End>(endContract) });

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'user',
        column: col('name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.dataTransform(this.endContract, 'backfill-user-name', {
        backfillsColumn: { schema: 'public', table: 'user', column: 'name' },
        check: () => db.public.user.select('id').where((f, fns) => fns.eq(f.name, null)).limit(1),
        run: () => db.public.user.update({ name: '' }).where((f, fns) => fns.eq(f.name, null)),
      }),
      this.setNotNull({ schema: 'public', table: 'user', column: 'name' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
```

`backfillsColumn` names the column the transform fills. Keep it: when `check` still finds rows after `run`, the apply fails, changes nothing, and counts the rows that still hold NULL, as on SQLite: `1 row of "user" still holds NULL in "name" after its backfill step, so it cannot become required.` The advice then says to make `run` fill every row in that `migration.ts` and re-run `db migrate`. Without `backfillsColumn` the same failure reports only that the postcheck failed.

`run` takes one closure, or an array of closures, each returning one query: `run: [() => db.public.user.update(…), () => db.public.post.update(…)]`. It does not take one closure that returns an array.

Self-emit:

```bash
node migrations/app/20260515T1200_add_user_name/migration.ts
```

### A required field of a variant that shares its base model's table

On PostgreSQL such a field, `Bug.severity String` with `Bug` stored in `task`, is stored in a nullable column, and a check requires it in bug rows only (`"type" NOT IN ('bug') OR "severity" IS NOT NULL`). When the check is added while bug rows hold NULL, the apply stops, counts only those rows and names `Bug.severity`. `--backfill Bug.severity` then writes no `dataTransform`: it writes a fill that already limits the rows, with one slot for the value, before the check:

```typescript
this.fillVariantColumn({
  schema: 'public',
  table: 'task',
  column: 'severity',
  variants: { discriminatorColumn: 'type', values: ['bug'] },
  value: placeholder('Bug.severity:value'),
}),
```

Replace `placeholder('Bug.severity:value')` with the value, self-emit, then `db migrate`. Leave `variants` as written: it keeps the other variants' rows unchanged. When several variants require the same column, each `--backfill` writes its own fill for its own variant, and a variant whose field no statement names stops the apply at the check, naming that field.

### SQLite

On SQLite, `--backfill User.name` writes a `dataTransform` with one slot, `User.name:run`, and no `check`; the table rebuild after it makes the column required, and fails, changing nothing, if a row still has no value. `run` is a closure that returns the SQL text of one statement:

```typescript
dataTransform({
  id: 'data_migration.backfill-User-name',
  label: 'Backfill NULLs in "User"."name" before NOT NULL tightening',
  table: 'User',
  description: 'Backfill NULL name values in User',
  run: () => `UPDATE "User" SET name = 'user ' || id WHERE name IS NULL`,
}),
```

Write the statement so it fills every row the field has no value in, then self-emit with `node <package dir>/migration.ts` as on Postgres.

Self-emit regenerates `ops.json` and recomputes `migrationHash` in `migration.json`. The next `db migrate` will see a consistent package.

### Mongo

Mongo `dataTransform` is a free factory that takes `{ check, run }`. Write both queries with `rawAggregate(collection, pipeline)` and `rawUpdateMany(collection, filter, update)`, which take the stored collection and field names. `db migrate` cannot yet apply a write made with the typed query builder, such as `query.from('users').match(…).updateMany(…)`: it stops with `Unknown DML command kind`. `check.source` finds a document that still has to change, so a run that stopped part way is finished by the next `db migrate`. The planner may leave `placeholder(...)` in place of a query until you write it. A rendered package binds its bookends through `startContractJson` / `endContractJson` exactly as on Postgres; a hand-authored `migration new` package may instead override `describe()` with the `from` / `to` hashes from its `migration.json`, as below.

```typescript
import { ObjectId } from '@prisma/orm-mongo/bson';
import {
  dataTransform,
  Migration,
  MigrationCLI,
  rawAggregate,
  rawUpdateMany,
} from '@prisma/orm-mongo/migration';

const openOldOrders = {
  customerId: new ObjectId('64b000000000000000000001'),
  createdAt: { $lt: new Date('2020-01-01T00:00:00Z') },
  state: 'open',
};

class M extends Migration {
  override describe() {
    return { from: '<hex>', to: '<hex>' };
  }

  override get operations() {
    return [
      dataTransform('close-old-orders', {
        check: {
          source: () => rawAggregate('orders', [{ $match: openOldOrders }, { $limit: 1 }]),
        },
        run: () => rawUpdateMany('orders', openOldOrders, { $set: { state: 'closed' } }),
      }),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
```

Self-emit the same way: `node <package dir>/migration.ts`. If the contract has not changed, the transform also needs an `invariantId` and a ref, or `db migrate` does not run it: see *Workflow — Author a migration by hand*.

**Dates, ObjectIds and other BSON values.** Write the value itself, in any filter, update, pipeline, check, validator or partial index (in a pipeline from the typed query builder, only in filters and literals; otherwise use `rawAggregate`): `new Date('2020-01-01T00:00:00Z')`, `/^a/i`, or a class imported from `@prisma/orm-mongo/bson` (`ObjectId`, `Long`, `Decimal128`, `UUID`, `BSONRegExp`, …). `ops.json` stores it as MongoDB Extended JSON (`{ "$oid": "…" }`), and `db migrate` turns it back. A string does not match a stored date or ObjectId.

- **Don't write Extended JSON in `migration.ts`,** such as `{ $oid: '…' }` copied from Compass or `mongoexport`. MongoDB does not read it as that value, so self-emit refuses it, and the message names the class to write. Operators such as `{ $regex: '^a', $options: 'i' }` are fine.
- **Self-emit also refuses `undefined`,** because `{ _id: undefined }` would select every document (write the missing value; don't leave the key out), and a regular expression with a flag other than `i`, `m` and `s`. The error is `MIGRATION.INVALID_OPERATION_ENTRY`; it gives the path of the value and what to write.
- **Pass an operation you assemble yourself, or change after a factory made it, to `encodeBsonValues`,** imported with the factories: `encodeBsonValues({ ...createIndex(…), postcheck: [myCheck] })`. The factories do this by themselves. Self-emit refuses an operation that needs it.
- **Change an operation with a spread, not by copying some of its fields.** An operation whose documents hold Extended JSON has a field `valueFormat` that says so. `{ ...made, label: 'Mine' }` keeps it. `{ id, label, operationClass, name, run: made.run, … }` loses it, and self-emit refuses that.

## A variant that gains or loses a table of its own

Adding `@@map` to a variant that shares its base model's table, or removing it from a variant with a table of its own, moves the variant's rows to other storage, and a plan does not move them: moving rows is a hand-written migration. On every SQL database the plan therefore starts with a check that the base table holds no row of the variant: an operation the planner writes, `requireNoVariantRows.<table>.<value>`, whose check description says what follows here. `migration plan` cannot see the rows, so it prints `MIGRATION.VARIANT_ROWS_NOT_MOVED`. On a database with rows of the variant, `db migrate` and `db update` stop at the check before changing anything, counting the rows (`"task" holds 2 rows whose "type" is 'bug'.`). With none, the plan applies as it is, and asks nothing about the columns or table only the variant used, since they hold none of its values; a column another variant still maps stays.

To keep the rows, write the move in the planned `migration.ts` (with `db update`, plan it with `migration plan` first):

1. Copy the variant's values into their new storage by the base table's key. The copy is a data change, so it goes in a data transform, as *Data changes go in a data transform* below says. On SQLite that is `dataTransform` with the copy as its SQL string. MySQL has no data transform yet, so there the copy is a `rawSql` step: tell the user, and if they choose it, record the choice beside the step. On Postgres the SQL query builder cannot express the copy yet (an insert whose rows come from a select, [prisma/orm#30488](https://github.com/prisma/orm/issues/30488), or an update from a joined table, [prisma/orm#30489](https://github.com/prisma/orm/issues/30489)), so follow *When the SQL query builder cannot express the transform*: stop and tell the user. If the user knowingly chooses raw SQL, keep it in a `this.dataTransform` whose `check` finds the variant's rows not yet copied, so the transform still refuses to finish while any remain, and record the choice beside it. When the variant moves to a table of its own and another variant still stores one of its columns in the base table (`Chore.note` in `note`), the bug rows' values stay in that column after the copy. On SQLite and MySQL, the copy also sets that column to NULL in the variant's rows after copying them. On Postgres the plan does it itself, with a `clearVariantColumn` step after the structural steps, which it asks nothing about.
2. Put it after the steps that create the new storage (the variant's table, or its columns on the base table), and move after it the steps that drop the old columns or table, and any check added over the new columns, such as the check a required field of a shared-table variant gets. On Postgres, keep it before the `clearVariantColumn` step too, if the plan has one: that step clears the values the copy reads.
3. Delete the operation that holds the planner's check (`requireNoVariantRows.<table>.<value>`, for example `requireNoVariantRows.task.bug`), which would otherwise still stop the migration, run `node` on `migration.ts` to write `ops.json` again, and apply it with `db migrate`.

## Data changes go in a data transform

**The rule.** A statement that inserts, updates or deletes rows, or selects rows to decide what to write, goes in a data transform (`dataTransform`), not in a `rawSql` step. The exception is a migration that changes only rows on SQLite or MySQL, because only a `rawSql` step can carry its `invariantId` there: [`deployed-migrations.md`](./deployed-migrations.md) § *Change what a deployed migration did*, step 3, has the form. Otherwise `rawSql` is for DDL that no operation factory expresses. DDL includes statements that convert stored values as part of a schema change, such as `ALTER COLUMN … TYPE … USING` and SQLite's table recreation: use the operation factory (`this.alterColumnType`, `this.recreateTable`). A `rawSql` step you write carries a precheck and a postcheck that test the live schema, and the class *Operation classes* under *Key Concepts* describes.

**Why.** Migrations form a graph (`references/migration-model.md`), and a migration is an edge. `db migrate` can run a migration on any database whose contract signature is at its `from` hash, however that database got there. Those databases share a schema but not their rows: on one the work is already done, on another it was never needed. A data transform stays correct on all of them for two reasons:

- **`check` is the guard.** The runner skips the transform when `check` finds no rows (the work is done or was never needed), runs `run` otherwise, and fails the migration if `check` still finds rows afterwards. `check` is optional in the type, but a transform without it runs `run` on every database and can never refuse, so always write it.
- **On Postgres, the queries are checked against a contract.** Self-emit checks each query plan against the contract passed to `this.dataTransform` and refuses a mismatch with `MIGRATION.DATA_TRANSFORM_CONTRACT_MISMATCH`.

A `rawSql` step that changes rows has neither: no contract checks its SQL, and its checks are whatever its author wrote.

**What each target checks.**

- **Postgres.** `this.dataTransform(this.endContract, name, { check, run })` takes query plans built with the SQL query builder; in `migration.ts`, pass `this.endContract` and build the queries with `postgres({ contract: contractFromJson<End>(endContract) }).sql`. Only builder queries count. A query from the client's raw lane (`db.raw.sql`) or one containing `fns.raw` passes the contract check, because the check compares only the plan's storage hash, but nothing checks its SQL against the contract. Treat it as raw SQL.
- **SQLite.** `dataTransform({ id, label, table, description, run })`, imported on the rendered `@prisma/orm-sqlite/migration` line, takes `run: () => string`, a SQL string. It has no `check`, and nothing checks the SQL against a contract. It is still the place for a data change on SQLite. Write `run` so that it changes nothing on a database where the work is done, for example `UPDATE … WHERE "col" IS NULL`.
- **Mongo.** `dataTransform(name, { check, run })` takes Mongo commands, such as the raw command classes in the example above. Nothing checks them against a contract. `check` works as on Postgres.

### When the SQL query builder cannot express the transform (Postgres)

Stop, and tell the user which part of the transform the builder cannot express. If the gap is one of these open issues, name the issue instead of filing a new one:

- An insert whose rows come from a select ([prisma/orm#30488](https://github.com/prisma/orm/issues/30488)).
- An update that sets a column from a subquery or a joined table ([prisma/orm#30489](https://github.com/prisma/orm/issues/30489)). Setting a column from another column of the same row works: `db.public.ask.update((row) => ({ stateEnteredAt: row.createdAt }))`.

For any other gap, offer to report it through `references/feedback.md`. Then let the user decide how to proceed. Never choose on your own to write the change as raw SQL (`rawSql`, `db.raw.sql` or `fns.raw`) or as a script that runs outside the migration. If the user knowingly chooses another route, record the choice and the reason where the next person will see it: a comment beside the step in `migration.ts`, and the pull request description.

### How a transform refuses bad data

Write `check` to find the rows the transform must fix. If `run` leaves any of them behind, for example rows whose values have no valid mapping, the postcheck fails and the migration stops with `MIGRATION.POSTCHECK_FAILED`. On Postgres `meta.failedCheck.operationId` names the transform. On Mongo `meta.operationId` and `meta.name` do. On Postgres the whole run rolls back. On Mongo nothing is undone: the documents `run` already changed stay changed, and operations that ran earlier stay applied; the contract signature stays at the last migration that finished. So on Mongo, write `run` so it is safe to run again, for example by filtering on the documents that still need the change. A SQLite transform has no `check`, so it cannot refuse this way. Do not add a raw step that raises an error. If the user wants the offending rows named, run a read-only query that selects them before migrating.

## Type changes and new required fields

Postgres and SQLite first; MongoDB below. `migration plan` cannot see rows, so these rules are about what you state, not what the table holds.

- **A type change that can lose values is a question.** Answer it with `--convert User.age` (the plan has a slot for the conversion: `using: placeholder('User.age:convert')` in `this.alterColumnType(...)` on Postgres, the column's copy expression in `this.recreateTable(...)` on SQLite; write SQL over the column, such as `'"age"::integer'`, self-emit, `db migrate`) or `--delete User.age` (the database's own cast runs; it is listed as `accept lossy type change of field "User.age"`). The cast may cut or round values: on Postgres a longer text is cut to a shorter `VarChar` and a number rounded to fewer digits. A value the cast cannot convert fails the apply, changes nothing, and the error names `--convert`. On SQLite the rebuild checks after its copy that every value took the new type: each column listed in `retypedColumns` is checked, as the conversion when it has a copy expression in `copyExpressions` and as SQLite's own cast when it has none, and a column with a copy expression that is not listed is checked as a conversion too. A hand-written rebuild that converts needs only its copy expression. A widening such as `int4` to `int8` asks nothing.
- **A new required field** gets a temporary value in the existing rows (`''`, `0`, `false`, …) with no question and no placeholder; the output names the field and the value. On SQLite the rebuild writes it in `temporaryValues: { name: sql`''` }`, apart from the conversions in `copyExpressions`. `--backfill User.name` writes a data transform to fill instead: add nullable, fill (`check` and `run` slots on Postgres, `run` on SQLite), then make it required. A new unique, primary-key or foreign-key field, or one whose values come from a value set, gets no temporary value: on a table with rows, use `--backfill`. Neither does a column with no `@default` of an extension type with no safe value, such as `cube.Cube` or a PostGIS geometry (a list of one is filled with `[]`): `migration plan` does not warn, and on a table with rows `db update` and `db migrate` fail the precheck and change nothing, so use `--backfill`, or add the field as optional first.
- **An optional field made required** is tightened directly. If rows hold NULL, the apply fails and counts them (`3 rows of "Item" hold NULL in "note", so it cannot become required.`); set the values and re-run, or plan with `--backfill`. A required field of a variant that shares its base model's table works the same way on PostgreSQL, counting only that variant's rows; its `--backfill` writes `fillVariantColumn` (see *A required field of a variant that shares its base model's table*).
- **On MongoDB** the same questions are asked about the documents. A validator change (`collMod(..., { ..., checkDocuments: true })`) checks the documents as its own precheck, after the plan's rewrites, and stops while one does not fit; operations that ran before it stay applied, and a re-run skips them. To apply a validator over documents that do not fit, set `checkDocuments: false` on its `collMod` in `migration.ts`. `--delete User.age` casts with `$convert` (`castField`), only where the result keeps what the values mean: `String` to `Boolean` or `DateTime` to `Int` offer `--convert` only; a cast that keeps every value, such as `Int` to `BigInt`, asks nothing. `--convert User.age` and `--backfill User.plan` write `dataTransform('User.age', { check, run })` with the filter written and the update as `placeholder('User.age:update')`, which you replace with an update document (`{ $set: { … } }`) or an aggregation pipeline (`[{ $set: { age: { $toInt: '$age' } } }]`); the `run` uses `rawUpdateMany(..., { bypassDocumentValidation: true })`, and a hand-written one must skip validation too. A new required field gets a temporary value (`fillField`), or none, as the table after this paragraph says. A discriminator renamed without `--rename` is refused, and the refusal gives the `--rename` to pass; a model's first discriminator is left to the document check. On a collection with documents, such a field stops the apply: a unique one at its index build, where the documents that lack it all hold `null`, and any other at the validator change's document check. Both errors name `--backfill`, so use it. A required field of a variant new to the collection, such as `Bug.severity` when `Task` gains its first discriminator, has no documents to backfill yet: set it in the update you write for `--backfill Task.type`, or keep it optional until a later change. A field that gains an enum or changes type inside a value object is not a statement: the plan warns, and you add a `dataTransform` before the validator change.

  | New required field on MongoDB | Temporary value |
  | --- | --- |
  | A string | `""` |
  | A number | `0` |
  | A boolean | `false` |
  | A date or calendar date | the epoch, `1970-01-01` |
  | A time | `00:00:00.000` |
  | A duration | `PT0S` |
  | An ObjectId | `000000000000000000000000` |
  | `Json` | `{}` |
  | A list | `[]` |

  No temporary value, and the plan warns, naming `--backfill`:

  - binary data, `Bson`, a vector, an enum or a value object;
  - a field under a unique index.

  No temporary value and no warning: a variant's discriminator, since no temporary value names a variant.
- **A rule somebody added to a MongoDB validator by hand,** such as an `$expr` beside Prisma's `$jsonSchema`: `db update` removes it, and `db migrate` stops at it. See *Workflow — A rule somebody added to a MongoDB validator*.
- **Adopting a Prisma 6 MongoDB database.** A Prisma 6 database has no validator, and the first Prisma 8 plan adds one, which checks the documents first. If documents do not fit, the apply stops and names what the change touches, one `_id`, and the `mongosh` query that finds the rest. The error says why the document it shows does not fit, such as a field the new validator does not name. Fix those documents and run the command again; a plain update works, since the collection has no validator yet. Or, under `db migrate`, apply the validator over them: set `checkDocuments: false` on that `collMod` in `migration.ts`, run the file with `node`, and run `db migrate` again; they then fail their next update until they fit.
- **Following failure advice under `db migrate`:** the migration is already written, so the error says to copy any code you wrote in its `migration.ts`, delete its directory, and run the printed `migration plan --from <hash> --name <name> …` command, which keeps the migration's name, together with the other statements you planned it with. When a way out changes the contract source first, such as making a field optional again, it says to run `contract emit` before planning again, because `migration plan` reads the emitted contract. Paths in the advice are relative to the directory the command ran from, and the commands it prints repeat the `--config` it was given, so each runs as printed from there. A printed command that connects to a database carries `--db <url>` when the run was given `--db`, or when `db.connection` in `prisma.config.ts` has no value (for example, its environment variable is not set): replace `<url>` with the database's URL.

## Workflow — Author a migration by hand

The concept: the same `Migration` class shape lets you author operations directly when the planner has nothing to plan (a custom data fix, an extension install, a baseline). Even here you don't write the file from scratch — `migration new` renders an empty package for you, and you edit the `operations` getter inside it, then self-emit.

```bash
pnpm prisma migration new --name <snake_slug>
```

When the emitted contract has not changed, the new migration starts and ends at the same contract, and `migration new` needs `--from <contract>`. Such a migration must have a data step: without one, `db migrate` refuses it with `MIGRATION.CONTRACT_SPACE_VIOLATION`, and every later run, until you delete it or, if no database has applied it, add a data step and run its `migration.ts` with `node` again. With one, `db migrate` runs it only when the ref it goes to requires an invariant the migration provides; otherwise it reports the database as up to date. On PostgreSQL and MongoDB, give its data transform a new `invariantId`, one the database does not record yet (an id it already records counts as provided, so the migration is skipped), add that id to the `invariants` of a new ref, one that declares no policies, that names the contract (`migration ref set <ref> <contract>` writes the ref, then `migration ref invariant add <ref> <id>` adds the id), and apply it with `db migrate --to <ref>`. On SQLite (whose `dataTransform` takes no `invariantId`) and MySQL (which has no `dataTransform`), a `rawSql` step carries the id instead: [`deployed-migrations.md`](./deployed-migrations.md) § *Change what a deployed migration did*, step 3, has the form.

On Postgres the operations are **methods on the `Migration` base class**, each taking one options object (`this.addColumn({ schema, table, column })`); only helpers such as `col(...)` and `rawSql(...)` are imported, on the rendered `@prisma/orm-postgres/migration` line. On Mongo the operations are **free factories** imported from `@prisma/orm-mongo/migration`. The authoritative list for either target is the base class / module's declaration file in your `node_modules`.

**Postgres** operations (representative set, all `this.<name>({...})`):

- Tables: `createTable`, `renameTable`, `dropTable`. `renameTable` reads the migration's start and end contracts and returns the table rename plus a rename of every constraint and index named after the old table, so spread it: `...this.renameTable({ table: 'userProfile', to: 'UserProfile' })`.
- Columns: `addColumn` (`column: col(name, nativeType, { codecRef })`), `renameColumn` (also renames the constraints and indexes named after the column, so spread it: `...this.renameColumn({ table: 'User', column: 'email', to: 'emailAddress' })`), `dropColumn`, `alterColumnType({ schema, table, column, type, using? })` (`type` is the new type as a migration writes it, such as `int8` or `varchar(20)`; `using` is a SQL expression over the column that converts each value, and without it the database casts the column; the class is `'data'` with `using` and `'destructive'` without it; pass `operationClass: 'widening'` only when every value of the old type converts to the new type unchanged, such as `int4` to `int8`; on a column that owns a sequence it also changes the sequence to the new width, and refuses to narrow past the sequence's last value; a column whose `nextval` default uses a sequence it does not own gets only the type change; with `using`, it refuses with `MIGRATION.ALTER_COLUMN_TYPE_USING_WITHOUT_TYPE_CHANGE` when the start contract already gives the column that type, since the runner would skip the conversion: write a `this.dataTransform` instead), `setNotNull`, `dropNotNull`, `setDefault` (`column: col(name, nativeType, { default: lit(value) or fn(…), codecRef })`, where `fn` takes a SQL expression; `fn`, `checkExpression` and the methods that take a SQL fragment accept a ``sql`...` `` value, which generated files write, or a string; a `sql` value's text is canonicalized like a contract's, a string is kept exactly as written, so do not wrap a committed string in `sql`; `fn('autoincrement()')` on a smallint, integer or bigint column reuses any sequence the column already owns (found with `pg_get_serial_sequence`), creates `{table}_{column}_seq` only when it owns none, attaches it, and starts it past the column's largest value; `setDefault` takes no `operationClass`: the class comes from the migration's start contract after earlier renames, `widening` when the column had a default and `additive` otherwise; a literal or function default has no postcheck, so it always runs and the final schema check compares the value), `dropDefault`.
- Constraints: `addPrimaryKey`, `addForeignKey`, `addUnique`, `addCheckConstraint`, `renameConstraint` (`kind`: `primaryKey`, `unique`, `foreignKey` or `checkConstraint`), `renameCheckConstraint`, `dropCheckConstraint`, `dropConstraint`.
- Indexes: `createIndex`, `renameIndex`, `dropIndex`.
- Enums: `createNativeEnumType`, `addNativeEnumValue`, `dropNativeEnumType`.
- Row-level security: `enableRowLevelSecurity`, `disableRowLevelSecurity`, `createRlsPolicy`, `renameRlsPolicy`, `dropRlsPolicy`.
- Dependencies: `createSchema`, `createExtension`, `dropExtension`, `setExtensionSchema`, `installExtension`.
- Free helpers on the import line: `col`, `primaryKey`, `unique`, `foreignKey`, `checkExpression`, `lit`, `fn` (column and constraint descriptors), and `rawSql({ id, label, operationClass, target, precheck, execute, postcheck, ... })` for DDL that no operation factory expresses. Don't use `rawSql` for inserts, updates or deletes, with the one exception *Data changes go in a data transform* names. Its SQL is an ordinary JavaScript string, and so is the one `run` returns on SQLite. JavaScript drops a single backslash there with no error, so double every backslash the database should receive (`'\\'`), and write four on MySQL and MariaDB, which drop one inside a quoted string too. The runner runs an operation's postchecks first and skips the operation when they all hold, so a `rawSql` postcheck must hold only when the operation's full effect is in place. If you cannot check that, leave `postcheck` empty: the operation then always runs.
- Data transforms: `this.dataTransform(this.endContract, name, { check, run })`, using the migration's hydrated `this.endContract` view.

**Mongo** factories (from `@prisma/orm-mongo/migration`):

- Collections: `createCollection`, `dropCollection`, `renameCollection(from, to)` (keeps the documents, indexes and validator), `validatedCollection`, `setValidation`.
- Indexes: `createIndex`, `dropIndex`.
- Document rewrites: `renameField(collection, from, to, { filter? })` and `unsetField(collection, field, { filter? })`, each one `updateMany` that skips validation; `filter` limits them to one variant's documents, such as `{ filter: { type: 'bug' } }`. `fillField({ collection, field, value, filter? })` sets a field where it is missing or `null`, to any BSON value, such as `new Date('2020-01-01T00:00:00Z')`. The value is an aggregation expression, so write text that starts with `$` as `{ $literal: '$name' }`: `'$name'` would copy the field `name`. `castField({ collection, field, from: ['string'], to: 'int', filter? })` converts a field's values to another BSON type. Inside a field's value: `renameStoredKey`, `removeStoredKey` and `fillStoredKey`, each taking `{ collection, field, path, filter? }` with `path` a JSONPath such as `'$[*].street'`. Stored values: `replaceStoredValue` and `removeStoredValue`, taking `{ collection, field, path?, … }`. `deleteDocuments({ collection, filter })` deletes documents.
- Collection options: `collMod`.
- Data transforms: `dataTransform(name, { check, run })` (free factory), with `rawAggregate(collection, pipeline)` and `rawUpdateMany(collection, filter, update)` for its queries.
- An operation you assemble yourself: `encodeBsonValues(operation)`, see *Dates, ObjectIds and other BSON values* above.

Self-emit (`node <package dir>/migration.ts`) after each edit.

## Workflow — Inspect the live schema

The concept: `db schema` is read-only and never writes files. It prints the live schema as a tree by default or as JSON with `--json`. Use it during planning and as part of verification.

```bash
pnpm prisma db schema --db $DATABASE_URL
pnpm prisma db schema --db $DATABASE_URL --json > schema.json
```

There is no built-in filter flag — pipe the JSON through `jq` (or your favourite JSON tool) if you only want one table.

## Workflow — Verify contract vs DB (diagnostic)

The concept: `db verify` is a **standalone diagnostic** — not a routine step after `db update` or `db migrate` on the happy path (those commands already verify and advance the contract signature when they succeed). Reach for `db verify` when you suspect drift or need to prove the DB matches the contract:

- Following manual SQL or ad-hoc edits outside Prisma 8.
- When restoring a database from backup.
- If a `db migrate` fails or partially applies (especially on Mongo, where DDL is resumable rather than transaction-wrapped).
- When `CONTRACT.SIGNATURE_MISMATCH` / `CONTRACT.SIGNATURE_MISSING` surfaces at runtime or from another command.

Modes:

- Default — full verification (schema + signature).
- `--signature-only` — skip schema verification, only check the signature.
- `--schema-only` — skip signature verification, only check schema satisfies contract.
- `--strict` adds: schema elements not present in the contract are an error (default is "DB may have extras").

```bash
pnpm prisma db verify --db $DATABASE_URL
```

`db verify` exits `0` when everything matches, `4` when it ran and found something, and `2` only when it could not run. Findings ride the completed envelope as `error` diagnostics: `CONTRACT.SIGNATURE_MISMATCH`, `CONTRACT.SIGNATURE_MISSING`, `CONTRACT.TARGET_MISMATCH`, `CONTRACT.SCHEMA_VERIFICATION_FAILED` (with `meta.schemaIssues` listing the schema diff issues).

## Policies: what a database says about how it may change

Every database records two policies, and every command that changes a database obeys them, except that `db init` checks only the change policy. On Postgres they are in `prisma.config`, and on SQLite, MySQL, MariaDB and MongoDB in `prisma_config`. `prisma migration status --db <url>` shows them:

- In its text, under `change policy` and `data protection`; in its `--json` result, as `policies`. A setting the database does not record is shown at its default.
- Given `--to <ref>`, it also reports where the ref's declared policies differ from the database's.
- When it reads them only to show them, a failed read, such as by a role that may not read them, gives no warning and never fails the command (only a fault in Prisma's own code does): the text says they could not be read, and `--json` has `policiesUnreadable` (`{ code, databaseConfigLocation }`) in place of `policies`.
- When a comparison with `--to <ref>` or its advice needs them, a read the role may not make is the warning `CONTRACT.DATABASE_POLICIES_READ_FAILED`, and any other failed read, a `DRIVER.*` error included, fails the command.
- Policies that are not valid always get the warning `CONTRACT.DATABASE_POLICIES_CORRUPT`.

**Change policy.** The strategies the database may be changed by:

| Strategy | What it means | Commands |
|---|---|---|
| `migrate` | Walk the migration graph, running recorded migrations | `db migrate`, a Composer deploy |
| `reconcile` | Plan and apply the difference to a contract, then sign | `db init`, `db update`, `db sign` |

A database that records nothing permits both. Production records `["migrate"]`, so `db init`, `db update` and `db sign` refuse it with `MIGRATION.CHANGE_POLICY_FORBIDS`, in a dry run too. The off-graph error (`MIGRATION.SIGNATURE_NOT_IN_GRAPH`) reads the policy and gives only the recovery it permits.

**Data protection policy.** `dataLoss` and `accessWidening`, each `data-loss-forbidden` / `data-loss-with-consent` / `data-loss-permitted` (and the `access-widening-` forms). `with-consent` is the default and is today's behaviour: `db update` asks, and a migration carries the consent given when it was planned. Every command that changes a database except `db init` enforces them before it runs anything:

| Level | `db update` | `db migrate`, a Composer deploy | `migration plan --to <ref>` |
|---|---|---|---|
| `forbidden` | Refuses the change, even with `--delete` or `--allow` | Refuses a run containing a migration that does it | Refuses to write the migration, when the ref declares the level |
| `with-consent` | Asks (`--delete`, `--rename`, `--allow`) | Runs | Asks about data loss |
| `permitted` | Does not ask; an unanswered loss is a delete, and `--rename` still applies; a `--delete` or `--allow` given anyway is accepted | Runs | Asks about data loss |

A refusal is `MIGRATION.DATA_PROTECTION_FORBIDS`; `meta.operations` lists each refused operation, and for `db migrate` the migration that contains it. Under `forbidden` the operation cannot run on that database at all, and `--delete` or `--allow` changes nothing.

After a refused `db update` or `migration plan`, there are three ways out:

- **The subject was only renamed.** Say so with `--rename`, and run the command again with it. It ends where the refused command was going.
- **A field's type changed.** Running the refused command again would plan the same type change and be refused again, so the change goes through a migration:
  1. Plan it with `migration plan --from db --convert <field>`.
  2. Write the conversion in the migration.ts that plan writes, and run that migration.ts with `node`.
  3. Apply it with `db migrate`.

  If the refused command had `--to <ref>`, pass the same `--to <ref>` to both `migration plan` and `db migrate`, as the CLI's advice does. It ends where the refused command was going, with no re-run to the emitted contract.
- **Otherwise, put back what the operations remove.** This is the one way out that needs the re-run to the emitted contract:
  1. Put back in the contract source what the operations remove (or the access rules as they were).
  2. Run `contract emit`.
  3. Run again without `--to`, without `--permit-policy-change` (it needs `--to`), and without the consent of each refused setting (`--delete` for data loss, `--allow` for access). Keep the other consents.

  That run goes to the emitted contract, and ends there. If the refused run's `--to` named a ref, that run moves the ref only when it is given `--advance-ref <ref>`: after `db update`, add it to the run, since `migration ref set` takes only a contract a migration on disk ends at; after `migration plan`, point the ref at the emitted contract with `migration ref set <ref> <contract>` once the migration is planned. If the refused run also had `--permit-policy-change`, that run records none of the ref's policies: once the ref names the emitted contract, run the same command with `--to <ref> --permit-policy-change` and without its statements (after `db update`, `db update --to <ref> --permit-policy-change`) to record them.

When `db migrate` refused a recorded migration, first find out whether another database has applied it. If one has, such as staging under a looser policy, keep the migration as it is: it is the record of what that database ran. Tell the user that the refusing database cannot run it; do not suggest changing the policy that refused it. If none has, recover like this:

1. Decide how the contract keeps what the migration would lose: `--rename` if a model or field was only renamed, `--convert` if a field's type changed, otherwise put back in the contract what the migration removes (a model, field, enum value or access rule) and run `prisma contract emit`, because `migration plan` reads the emitted contract. Never only take the operation out of the migration: the database would keep what the contract no longer describes, so the two disagree, and the next `db update` plans the same change and is refused.
2. Find the refused migration and every later migration no database has applied. `prisma migration list` shows the chain; it does not show what other databases have applied, so ask the user when you cannot tell. Save any operations someone wrote by hand in any of them, because planning again does not carry them over.
3. Note the `from` hash in the first one's `migration.json`, then delete all of them: left on disk, they are still the ones `db migrate` runs.
4. Plan once from that hash: `prisma migration plan --from <hash>`, with the `--rename` or `--convert` from step 1. `--from` can be left out when the `db` ref already names that hash.
5. If you put something back in the contract, its hash changed, so a ref that named the end of a deleted migration (such as `production`) no longer names a contract in the graph. Point it at the new migration: `prisma migration ref set <ref> <new migration directory>`. After `--rename` or `--convert` the hash is unchanged and the ref still works.
6. If you saved operations, put them into the new migration's `migration.ts` and run it again to re-emit (*Self-emit* above). If step 4 found nothing to plan, there is no new migration to put them into: tell the user, because a saved data operation then needs a migration of its own (*Author a migration by hand*). Then run `db migrate`.

Copying the data elsewhere first does not help: the drop is still a drop. Whether the database's own recorded policy or a ref's declared policy refused it (`migration plan --to <ref>`, or a deploy given `--permit-policy-change`), fix the refused work or tell the user. Never change a database's or a ref's policies to get past a refusal, by hand or with `migration ref policy`, and never suggest that anyone, the owner included, does. When `db migrate` or `db update` refuses an operation in an extension's contract space (`migrations/<extension-space-id>/`), the migration belongs to that extension's package: do not edit or delete it, and planning in the application does not replace it. Do not go back to an earlier version of the extension either: a database that already applied the later migration could then no longer be migrated. Ask the extension's author for a version without that operation, and tell the user.

A loss is an operation whose class is `destructive`. An access change is disabling row-level security or dropping a row-level-security policy (Postgres only); `access-widening-forbidden` refuses both, though a dropped policy may narrow access as well as widen it. In a recorded migration these are recognised from the operation itself, so an access change written as raw SQL is not seen: `access-widening-forbidden` does not stop a hand-written `DISABLE ROW LEVEL SECURITY`. Adding a policy, or changing a policy's condition, is not counted as an access change by any command.

**Declaring policies.** A ref declares the policies its database should have, in the `policies` field of its file. Every key is optional, and a key you leave out declares nothing, which is not the same as declaring the default:

```json
// migrations/app/refs/production.json
{
  "formatVersion": 1,
  "hash": "4b1c…e09a",
  "invariants": [],
  "policies": {
    "change": ["migrate"],
    "dataProtection": { "dataLoss": "data-loss-with-consent", "accessWidening": "access-widening-forbidden" }
  }
}
```

Write the field by hand, or with the `migration ref policy` commands, which change only the ref file and never connect to a database:

| Command | What it does |
|---|---|
| `prisma migration ref policy show <ref>` | Prints each setting the ref declares, or "not declared". It is what the ref declares, not what a database has; `migration status --to <ref> --db <url>` compares the two. |
| `prisma migration ref policy set <ref> --change <strategy> --data-loss <level> --access-widening <level>` | Writes the settings named and leaves the rest. `--change` is repeatable and replaces the declared list. A level is `forbidden`, `with-consent` or `permitted`. An invalid value is refused before the file is touched. |
| `prisma migration ref policy delete <ref> <setting>...` | Removes settings (`change`, `dataProtection.dataLoss`, `dataProtection.accessWidening`, or `data-loss`, `access-widening`), so the ref declares nothing about them. |

`set` and `delete` print each changed setting before and after, labelled `tightens`, `loosens` or `unchanged`, and `--json` returns `{ ref: { name }, policies, changes }`, leaving out every setting the ref does not declare. A ref's policies record what the team decided about how that database may change, and a change to them is reviewed like code.

No other command changes a ref's policies. Commands that rewrite a ref (`migration ref set`, `db update`, `db sign`, `db migrate`, and the `migration ref invariant` and `migration ref policy` commands) keep the `hash`, `invariants` and `policies` they do not change, write the invariants sorted, and write `formatVersion` themselves. Of the commands that move a ref, only `migration ref set <ref> <other-ref>` adds invariants: those the other ref requires. A ref file with any other field is refused with `MIGRATION.INVALID_REF_FILE`, and the file is left as it was: remove the field by hand.

**Applying a declared policy.**

- **A difference stops the run.** `db migrate --to <ref>` and `db update --to <ref>` compare the ref's declarations with the database before running anything. If they differ, the command fails with `MIGRATION.POLICY_MISMATCH` and runs no migration and changes no policy. A setting the ref stops declaring is not a difference: it is no longer compared, and the database keeps the value it records.
- **Consent applies the ref's policies.** The database's policy changes only when the run is told it may: `prisma db migrate --to production --permit-policy-change --db <url>`. The run is checked against the ref's policies, runs, and records them in the database (on Postgres in `prisma.config`, on SQLite, MySQL, MariaDB and MongoDB in `prisma_config`) when it succeeds, so a failed run leaves the old policy. On MongoDB, which has no transaction around a run, a run that fails after it wrote the policies leaves them: for example when it then finds that another command moved the database at the same time (`MIGRATION.CONCURRENT_CHANGE`), when it cannot read the signature again, or when a later space fails. After such a failure, check the database with `prisma db verify` and `prisma migration status` before running anything else. With nothing pending, it writes only the policies. If the ref's new policies forbid a pending migration (for example `data-loss-forbidden` and a migration that drops a column), the run is refused and records nothing: deal with that migration as *Policies* above says. If the ref's change policy does not include `migrate`, `db migrate` is refused even with the flag; apply such a ref with `db update --to <ref> --permit-policy-change`.
- **A pipeline chooses whether to pass the flag.** A pipeline that should apply reviewed policy changes passes it on every deploy: any merged change to a setting the ref declares is then applied on the next deploy, with no separate decision, so the review of that change is the decision, unless a pending migration the new policies forbid, or a change policy without `migrate`, refuses that deploy, as above. A ref that declares no policies is accepted and changes nothing. A cautious team leaves the flag out and applies policy changes by hand.
- **A Composer deploy never passes it.** When a setting the ref declares differs from the database's, the next deploy fails with `MIGRATION.POLICY_MISMATCH` until whoever administers the database applies them by hand as above, from the commit being deployed, since that run also applies the migrations pending up to the ref. A ref whose change policy lacks `migrate` is applied with `db update` instead, which applies no migration files, and every later Composer deploy, which runs `db migrate`, is refused.
- **The flag needs `--to <ref>`.** With a hash, `@db`, `@empty` or no `--to`, the command fails before it connects.

The flag is consent, like `--delete`. It is for the person who owns the database and reviewed the ref change. Never add it to make your own deploy pass, and never change a database's or a ref's policies, by hand or with `migration ref policy set` or `delete`, to get a deploy, a plan or `db update` past a refusal or a mismatch: the policy is there to stop exactly that.

## Workflow — Sign the database again

The concept: `db sign` rewrites the signature to the current contract hash and moves the `db` ref to it (`--advance-ref <name>` overrides the ref name; `--db` does not suppress the ref write; `--no-advance-ref` skips it). Use after a manual repair where the DB is the source of truth and the signature is stale. `db sign` performs a schema-verify first and refuses to sign a DB whose schema disagrees with the contract — so a successful sign always means the schema matches and the signature is now correct.

```bash
pnpm prisma db sign --db $DATABASE_URL
```

## Workflow — A database whose contract signature is not in the migration graph

**The symptom.** `db migrate` or a deploy fails with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`: the database's signature names a contract that no migration in `migrations/` starts or ends at. (Composer releases older than this skill print it as `MIGRATION_PATH_NOT_FOUND`, "no authored path from the database's current schema".)

**The usual cause.** The database applied a migration that was later planned again or deleted. The common case is a branch deployed to a shared environment, then rebased: each new plan of its migration has a new target hash, and the version the database applied is gone. The error's `why` names the last contract in the graph the database applied (`meta.lastGraphHash`) and the applied migrations that are no longer on disk (`meta.missingMigrations`).

**Never reset or drop the database.** It can always be moved. The error reads the database's change policy and gives the recovery it permits: the `db update` commands when the policy includes `reconcile`, otherwise the migration route. A database with no recorded policy permits both, and the error then gives the `db update` route; if you know the database changes only through migrations, take the migration route instead and declare that in its ref.

When the error names an extension's contract space (`meta.spaceId` is not `app`), that space's migrations come with the extension package: install a version of the extension whose migrations include the database's contract (`prisma migration list --space <space>` lists them), or ask its maintainers. The recoveries below are for the application space.

### When the database's history does not need to be kept (local, development, staging, preview)

Reconcile it to the target with `db update`:

1. `prisma db update --db $DATABASE_URL --to <target> --dry-run`, and read every operation, above all every drop.
2. `db update` does not run data transforms or seed steps. When the error has no `meta.lastGraphHash`, the ledger cannot say which migrations it would skip: stop and ask a person. Otherwise read the data transforms of the migrations on disk between `meta.lastGraphHash` and the target (`prisma migration list`, then each one's `migration.ts`). The migrations in `meta.missingMigrations` already ran on this database, so never repeat them; read them, in ledger order (`prisma migration log`) from the git commits that held them, only to learn what the database already holds, since a migration on disk may be a new plan of one of them. If a missing migration's source cannot be recovered, stop and ask a person. For each on-disk transform whose data matters and whose work the database does not already hold:
   - if it moves data into a new column or table, create that column or table by hand and copy the data with SQL, the way the transform would;
   - if it inserts rows the application needs, insert them by hand.

   Run the dry run again to confirm the drops that remain lose nothing you need.
3. `prisma db update --db $DATABASE_URL --to <target>`, answering the data-loss questions with `--delete` or `--rename` (see *Answer the data-loss questions*).
4. Deploy again. The deploy finds the database at its target.

### When the database changes only through migrations (production)

Author migrations that bring it back onto the graph, and deploy them. The contract signature's contract is `<signed contract hash>`; the last graph contract is `meta.lastGraphHash`. When the error has no `lastGraphHash`, the ledger shows no contract the database applied that is still in the graph, or could not be read: check with `prisma migration log`, and if no applied contract is in the graph, stop and ask a person.

`migration plan --to` accepts only contracts already in the graph, so the database's contract goes through the contract source:

1. Commit or copy aside any uncommitted edits to the contract source; step 4 restores it from `HEAD`. Then put the contract the database is at into the contract source. Prefer the contract source as it was when the deleted migration was planned: find the commit with `git log --all --oneline -- migrations/snapshots/<signed contract hash>` and check out the contract source file from it. If git no longer has it, infer it from the database into a separate file, `prisma contract infer --db $DATABASE_URL --output ./inferred.prisma` (without `--output` it overwrites the contract source), then copy that file over the contract source.
2. `prisma contract emit`, and check that the emitted storage hash is `<signed contract hash>`. If it is not, stop and ask a person.
3. Plan a migration from the last graph contract to the database's contract: `prisma migration plan --from <lastGraphHash> --name rejoin_<database>`. Nothing will run it against this database; it only puts the database's contract in the graph. A fresh database could still run it, so copy the data transforms of every migration in `meta.missingMigrations` into it, in ledger order (`prisma migration log`), from the git commits that held them, and review them.
4. Restore the contract source (`git checkout HEAD -- <contract source>`; without `HEAD` git restores the version step 1 staged), run `prisma contract emit`, then plan from the database's contract to the target: `prisma migration plan --from <signed contract hash> --name <slug>`. A plan that loses data needs `--delete` or `--rename` (see *Answer the data-loss questions*). Review it like any migration, and add data transforms for any data the deleted migration's replacement would have moved.
5. Check the route a new database would take. Path finding takes the shortest route, so if these two migrations make a shorter route from the last graph contract to the target than the main line, a new database would take it. Look at `prisma migration graph`; when they do, ask a person how to proceed.
6. Commit both migrations and deploy.

Do not `db sign` the database to a contract you inferred: that rewrites its signature without a migration, and a database whose change policy permits only migrations refuses it.

## Workflow — Recover from drift

On MongoDB, a finding `users/validator:$expr` or an extra `users/validator` is a rule somebody added by hand. The ways below delete it or can't hold it, so follow *Workflow — A rule somebody added to a MongoDB validator* instead.

The concept: drift means `db verify` reports the live DB schema doesn't match what the contract signature says it should be. Two valid moves, picked by which side is correct:

- **The contract is right; the DB is wrong** → run a migration. Either `db update`, on a database whose migration history does not need to be kept (a local, development, staging or preview database), or `migration plan` + `db migrate`, which every database accepts and a database that changes only through migrations, such as production requires.
- **The DB is right; the contract or signature is wrong** → edit the contract to match the DB (see `references/contract.md`), emit, then `db sign` to refresh the signature. The sign also moves the `db` ref to the signed hash; when the migration graph is non-empty and that hash is not a graph node, the next default `migration plan` refuses with `MIGRATION.HASH_NOT_IN_GRAPH` (see *The `db` ref points at a contract that is not in the migration graph* above for the recovery).

The diagnostic that reveals which side is right:

```bash
pnpm prisma db schema --db $DATABASE_URL --json
pnpm prisma db verify --db $DATABASE_URL --json
```

Use `db verify` to confirm which side is wrong, then re-run it after either branch until it returns `ok` with no diagnostics.

## Workflow — A rule somebody added to a MongoDB validator

The concept: Prisma gives a MongoDB collection a validator with one condition, a `$jsonSchema` made from the contract. Somebody can add conditions of their own by hand, such as an `$expr`. A contract can't hold them, and the database may hold the only copy. MongoDB replaces a validator as a whole, so a change of it removes them.

You are here when `db migrate` stopped with `MIGRATION.PRECHECK_FAILED` and `meta.removedConditions`, when `db verify` reports `users/validator:$expr` (or `users/validator`, a validator for which the contract has none), or when `db update` printed `MIGRATION.VALIDATOR_CONDITION_REMOVED`.

**First ask the user what the rule is for and whether it may go.** Don't run `db update` because `db verify` advises it: it removes the rule. To find such rules in a database, run `prisma db verify --schema-only --db <url>`. Without `--schema-only`, a database with pending migrations stops at its contract signature, and the schema isn't looked at. That output also lists what the pending migrations will change. To see a rule in full, and to save it, run `prisma db schema --db <url>`, which changes nothing. Under the collection's `validator` it prints a line for each rule, `condition {…}`; the part in braces is what `mongosh` takes. Copy it from this output and not from `--json`, which writes an ObjectId or a date as a plain string. Don't save a validator with `EJSON.stringify` to read it back with `EJSON.parse`: that drops what stands beside a string `$regex`.

**When `db migrate` stopped,** normally nothing has changed; the message says so first. When a rule was added during the run, the message says at its end which migrations are recorded and where the next run starts. For each collection it prints two lines for `mongosh`: one *adds* the rule to whatever validator the collection has at that time, so keep it, and one *removes* the rule from this database. Below them it names every pending operation that would remove the rule.

- **The rule has to stay.** Write it into the validator of *every* operation the message names, in its `migration.ts`, beside the operation's own `$jsonSchema`. The next run stops at one you leave out. The message prints the rule. Don't copy the `$jsonSchema` from the message: it is the old one.

  ```ts
  import { ObjectId } from '@prisma/orm-mongo/bson';

  collMod(
    'users',
    {
      validator: {
        $jsonSchema: { /* as it is in this file */ },
        $expr: { $ne: ['$owner', new ObjectId('64b000000000000000000001')] },
      },
      validationLevel: 'strict',
      validationAction: 'error',
    },
    { id: 'validator.users.update', operationClass: 'widening', checkDocuments: true },
  );
  ```

  Keep the operation's other options. When the message says that an operation sets `$expr` to another value, put both into a `$and` beside its `$jsonSchema`, in place of its `$expr`: `$and: [{ $expr: /* its own */ }, { $expr: /* the rule */ }]`. This works for a condition of any name; two `$and` become one with the entries of both. The message prints the finished `$and`; when it does, replace every condition it says it stands in place of. Import the BSON classes it uses, such as `ObjectId`, from `@prisma/orm-mongo/bson`, and copy the values as they are printed: `new BSONRegExp('a b', 'x')` and `{ $regex: 'a b', $options: 'x' }` match the same documents but count as different values, and so do two objects whose keys are in another order. The run then stops again. `setValidation(name, schema, options)` takes only a `$jsonSchema`: replace it with a `collMod` that has the schema as `validator.$jsonSchema`, the level and action beside `validator`, and `checkDocuments` in the last argument. With `checkDocuments: true` the run checks the documents against the rule too, and stops when one doesn't fit.

  The rule is enforced with the `validationLevel` and `validationAction` the operation sets, normally `strict` and `error`. The same holds for a rule you add back by hand after the run. If the collection was set to `warn` or `moderate` before, the rule now refuses documents it only warned about, so tell the user.

  The rule stays without a gap, and a new database gets it from `db migrate`, though not from `db init` or `db update`. Tell the user the cost: `db verify` goes on warning and `--strict` fails, and each later migration that changes this validator, also one already on disk, has to set the rule again. `migration plan` leaves it out. Then a database that has passed the earlier migration stops, but a new one, which runs both, loses the rule without a message.
- **The rule may go, from every database.** Give it with its value in the last argument of the first operation that would remove it. The message prints the option, filled in; copy it as it is:

  ```ts
  { checkDocuments: true, removeConditions: { $expr: { $ne: ['$owner', new ObjectId('64b000000000000000000001')] } } }
  ```

  A rule the option doesn't give still stops the run, and so does one of the same name with another value: the message then says that the option names another value. That is another rule, so ask the user about it too. A database that holds the rule with the accepted value loses it without a line in the output of `db migrate`: to see what goes, read the migration's `removeConditions`, not the deploy's output. The option takes one value for each name. When databases hold different rules under one name and all may go, give one here and run the line that removes the rule in the other databases. If `migration.ts` refuses a value, only the line that removes the rule is left. Prisma 8.0.1 refuses a migration with this option.
- **The rule may go, from this database only.** Run the line that removes it, then run `db migrate` again.
- **The migration is an extension's.** Nobody in this project can change it. Run the line that removes the rule, then `db migrate`, and when the rule has to stay, the line that adds it. Writes are not checked against the rule in between.

After a change to a `migration.ts`, run it with `node`, commit it, and deploy it. Staging or another database may already have applied the migration, and you may still change it: the contract it ends at and the `$jsonSchema` stay the same, and the rule is in no contract (`references/deployed-migrations.md` § *Key Concepts*, "A repair"). That database doesn't run the migration again, so it doesn't get a rule you wrote into it. Add it there with the line that adds it.

**When `db verify --strict` is red** and no migration is stopped:

- **The rule has to stay:** drop `--strict` in the pipeline, if the user agrees. `db verify` then still warns about the rule, but it no longer fails on any other extra object either. Or take the collection out of Prisma's hands, as below.
- **The rule may go,** and the database's change policy permits `db update`: run `prisma db update --dry-run` first, show the user what it removes, then run it without `--dry-run`.
- **The rule may go,** and the database changes only through migrations: when a migration that sets this validator is pending, give the rule with its value in its `removeConditions`, as above. Otherwise save the lines `prisma db schema` prints, and have whoever owns the database remove it there:

  ```js
  const { $expr, ...validator } = db.getCollectionInfos({ name: 'users' })[0].options.validator;
  db.runCommand({ collMod: 'users', validator });
  ```

  If another rule that stays has a regular expression with the option `x`, `mongosh` drops the option here. Then add `...` and that rule as `prisma db schema` prints it, after `...validator`: `validator: { ...validator, ...{…} }`.

**When `db update` removes it.** (At an extension's migration it stops like `db migrate`, with the same message.) The warning comes when the command ends, so run `db update --dry-run` first and show the user what it prints. One line sets the whole old validator again, with its old `$jsonSchema`, so MongoDB then refuses documents with fields the new one added. To put back only the rule, use the line that adds only what stood beside the `$jsonSchema`.

**To keep the rule for good,** take the collection out of Prisma's hands: `controlPolicy: 'external'` (`references/contract.md` § *Workflow — `@@control`*). Only a contract written in TypeScript can set it on MongoDB, so a project with a Prisma schema would have to write its whole contract in TypeScript first; don't start that in the middle of a deploy. Emit the contract, plan a migration, which has no operations for the collection, and deploy it. A migration that is already pending still sets the validator, so get that one through first, as above. The costs: Prisma then sets neither the validator nor the indexes of that collection and doesn't create it. `db verify` ignores what it has beyond the contract, and still fails when the collection or an index the contract declares is missing. A new database gets the rule only if a migration sets it or you add it by hand. `tolerated` doesn't help, because `db verify --strict` then fails on the whole validator.

At the switch, tell the user about two more costs:

- **The old `$jsonSchema` stays, and it is closed.** When somebody later adds a field to the model, MongoDB refuses to write it with `Document failed validation`, and neither `migration plan` nor `db verify --strict` says anything. So once the migration that made the collection `external` is deployed, take the old `$jsonSchema` out by hand in each database and keep only the rule. If a condition holds a regular expression with the option `x`, don't use `rule` below: `mongosh` drops the option as it reads the validator. Write the conditions there as `prisma db schema` prints them. In `mongosh`:

  ```js
  const { $jsonSchema, ...rule } = db.getCollectionInfos({ name: 'users' })[0].options.validator;
  db.runCommand({ collMod: 'users', validator: rule });
  ```

  MongoDB then no longer checks the fields of the documents. To keep that check, leave the `$jsonSchema` in and change it by hand for each new field. Or set `additionalProperties: true` in it, or, for a model with variants, in each entry of its `oneOf`: MongoDB then accepts new fields unchecked and still checks the others. A new database has the old `$jsonSchema` too, when earlier migrations create the collection, so one that CI builds each time needs this on every run.
- **Every new index is made by hand, in every database.** `db migrate` stops at its end when an index the contract declares is missing. On a new database, a plain `db migrate` therefore stops at the last migration. When that is also the only one, nothing is recorded, and a second run finds collections it wants to create. So migrate a new database in three steps:

  1. `prisma db migrate --to <the migration that made the collection external> --db <url>`
  2. Create the index in `mongosh`, for example `db.users.createIndex({ tag: 1 })`, with the name and options the contract gives it.
  3. `prisma db migrate --db <url>`

## Workflow — Recover from a partially-applied migration

The concept: on **Postgres**, the whole `db migrate` run is one transaction — a failure anywhere rolls back every migration the run had applied, and the contract signature stays where it was before the command. On **MySQL**, every DDL statement commits as it runs, so no transaction can undo an apply. The runner applies one contract space at a time and writes each space's signature and ledger entries (its record of the migrations it ran) as soon as that space's schema check passes. So a failure leaves every space before it migrated and signed, and leaves the operations that ran in the failing space applied. That space still records the contract it had, while holding part of the migration. Running `db migrate` again skips each operation whose check shows it already ran. On **Mongo**, no transaction can undo an apply either, but each migration is recorded when it has finished, so only the migration that stopped is left half done; *On MongoDB* below says how to go on. On MySQL and Mongo, diagnose with `db verify` / `db schema`, fix the failed package's `migration.ts`, self-emit, and re-run `db migrate`.

Failures that *can* leak partial state: MySQL and Mongo DDL that applied before the failure, and external side-effects (calls out to other systems from a `run` closure). On Postgres nothing runs outside the transaction — `rawSql(...)` steps are ordinary steps inside it and roll back with the rest.

Diagnose:

```bash
pnpm prisma db verify --json
pnpm prisma db schema --json
```

Fix and re-run `db migrate`:

```bash
node <package dir>/migration.ts
pnpm prisma db migrate
```

Every `prisma` command here addresses the database `prisma.config.ts` names, so the diagnosis and the re-run look at the same database; outside CI, the re-run also moves the `db` ref. For another database, add the same `--db <url>` to the diagnose commands and to `db migrate`, which then leaves the `db` ref alone.

If the failure was an out-of-band side-effect that left external systems half-changed, repair those by hand before re-applying.

**On MongoDB**, if `db migrate` of Prisma 8.0.1 stopped on the database, follow the section `mongo-recorded-migrations` of the upgrade instructions before you run `db migrate` again: 8.0.1 didn't record the migrations that had finished, and `db migrate` of any release would run them again, which can delete documents without a message. Don't use `db sign` or `db update` there instead: both record the contract without running the data transforms that are left.

Otherwise, the error names the migrations this run recorded, or the contract the database is recorded at, and the migration the next run starts at. `migration status` shows the recorded ones as applied. Finish the migration that stopped:

1. Fix what the error names. If that is in the data, fix it there and run `db migrate` again: operations whose check shows they ran are skipped.
2. If the migration itself is wrong, edit its `migration.ts`, run it with `node`, and run `db migrate` again. Keep the contract it ends at, because another database, such as staging, may already have applied it.
3. Only if that can't work, delete its directory and plan another one with the `migration plan --from …` the error gives. Give `--from`: the default is the `db` ref, which moves only when a command succeeds, so it still names the contract from before the run.

Before you run `db migrate` again, look for a `dropCollection` in the migration that stopped. It has no check, so it runs again, and if the same migration has since used the name again, it deletes the documents that are there now. If the migration drops `a` and has already renamed `b` to `a`, rename the collection back first, with `db.a.renameCollection('b')` in `mongosh`; the run then renames it again. If `b` exists again, or the migration has created `a` anew, stop and ask the user.

Do not change a recorded migration: no run applies it again to this database.

On a database that had no contract signature before the run, the error may offer `db sign`. If it also says that the database has a signature now, don't sign: go on as above. If the error starts by naming `db sign`, this run changed nothing: when the database was set up another way than with `db migrate` and already has the contract's schema, sign it, with the same `--db` and `--config`. Don't sign a database on which a `db migrate` stopped. `db sign` compares only the schema, so it can succeed while a data transform is unfinished or an index the contract doesn't name is missing; `db migrate` then says "Already up to date", and the rest never runs. Go on with the rest of the message instead.

If the error says that the run stopped while it recorded a migration, look with `migration status` first whether it is applied.

If the process was killed during the first run on a database without a signature, every later run can stop at the first migration, although it has finished. A killed run names no operation, so first find out with the user which migrations finished. If that stays unclear, don't write a signature: one that names too few runs a finished migration again, which can delete documents, and one that names too many skips a migration. Then write it by hand, as the upgrade instructions `mongo-recorded-migrations` describe for a database that 8.0.1 stopped.

Deploying the old version of the application again undoes nothing, so go forward. While the migration is half done, the version that still runs keeps writing the old shape. MongoDB refuses such a write when a migration has given the collection a new validator, also the one that stopped; the error names those collections. Where a write gets through, a recorded data transform doesn't run again to convert it. So once the old version has stopped, look for documents in the old shape: run the query of each transform's `check` again, and for a transform without one, write a query that finds what it should have changed. Convert what you find with a new migration. It starts and ends at the same contract, so `db migrate` runs it only with an `invariantId` and a ref that requires it: follow *Workflow — Author a migration by hand*.

If the error says that another command moved the contract signature, two runs worked on the database at the same time. Wait until the other has ended and run `db verify` before anything else: this run may have undone part of what the other did. Then look at the data that each data transform without a `check` changes, in the migrations both runs applied: it may have run twice, for example added an amount two times, and neither `db verify` nor `migration status` shows that. So let only one deploy run `db migrate` at a time.

## Workflow — Recover from `MIGRATION.HASH_MISMATCH`

The concept: `migrationHash` is content-addressed. A mismatch means `migration.json`'s stored hash disagrees with the hash recomputed from `ops.json` (and metadata). The cause is that `ops.json` or `migration.json` was edited by hand or only partly written; an edit to `migration.ts` alone does not cause it. On MongoDB, Prisma 8.0.1 or earlier also wrote such a package when `migration.ts` held a date, an ObjectId or another BSON value; self-emitting with a later release repairs it. If a database has already applied the migration, restore the package from version control: self-emitting keeps an edited `createdAt`, or writes a new one when the file cannot be read, and so can give the migration a new hash that the database's ledger does not know. If no database has applied it, self-emit it:

```bash
node <package dir>/migration.ts
pnpm prisma db migrate
```

This applies to the database `prisma.config.ts` names and, outside CI, moves the `db` ref with it. For another database, add `--db <url>`.

If self-emit itself fails (e.g. the contract has moved on and the operations no longer make sense against the migration's end contract), the package is stale. Either restore it from version control or delete it and re-plan with `migration plan`.

## Workflow — Answer the data-loss questions (`migration plan` and `db update`)

The concept: the planner cannot tell whether a dropped model or field was meant to go, or was renamed. So before `migration plan` writes a package, or `db update` applies, the command asks one question per model, field or storage name an operation would lose data from. `db update` also asks one per model whose rows an operation would open up, such as dropping a row-level-security policy. Each question is answered by a statement:

- `--delete <subject>` lets the data go: `--delete Legacy`, `--delete User.nickname`. A subject no model stores is named by its storage name (`public.audit_log` on Postgres, `audit_log` on SQLite, `profiles.nickname` for a MongoDB field when `db update` has no snapshot of the origin contract) and can only be deleted. On MongoDB, removing a field from a model is asked about, and `--delete` removes it from every document that holds it.
- To keep the data of a storage name that was renamed, follow the steps the question prints. They record the contract the database is at, then you run the command again and answer with `--rename`:
  - When the database's contract signature names a contract whose snapshot is missing, the steps store that snapshot with `db update --advance-ref <ref>`.
  - When the database has no contract signature, they record the contract it is at with `db sign --advance-ref <ref>`.
  - Use `db` as `<ref>` only for your development database: `prisma db sign --advance-ref db`. For any other database, such as staging, use a ref name no ref in your migrations uses yet, never a ref a deploy runs to, for example `prisma db sign --advance-ref staging-adopt --db "$STAGING_URL"`. That keeps the `db` ref on your development database's contract.
- `--rename <subject>:<new name>` keeps it under a new name: `--rename Profile:User`, or for a field `--rename User.nickname:User.handle` (the new name keeps its model). A field of a renamed model is named through the new name (`--delete User.nickname` after `--rename Profile:User`).
- On Postgres, namespaces are subjects too. `--rename public.Invoice:billing.Invoice` moves a model to another namespace, creating the schema if needed. `--rename billing:finance` renames a namespace; namespace renames run first, whatever order the flags are in. A namespace removed from the contract is asked about one model at a time, and `--delete billing` answers all of them; a table in it that no contract declares is its own question, `--delete billing.audit_log`. `public` and a schema another contract space declares cannot be renamed. When a name is both a namespace and a model, name the model with its namespace (`app.billing:app.finance`).
- On Postgres and SQLite, enum values are subjects too. A member removed from an enum is asked about as `Status.ARCHIVED`. `--rename Status.ARCHIVED:Status.RETIRED` replaces the stored value in every row and list that holds it; `--delete Status.ARCHIVED` sets it to NULL in optional columns and takes it out of lists. While rows of a required column hold it, the apply fails with `MIGRATION.PRECHECK_FAILED` and changes nothing; follow its next actions (rename to a new member, or keep the rows by hand). A member renamed with its stored value kept changes nothing. A member that keeps its name but stores a new value (`ARCHIVED = "archived"` to `ARCHIVED = "old"`) needs no statement: the plan replaces the value in every row and list, and asks nothing. Values that shift along (3 to 4 while 4 to 5) work in one run. Values that move in a cycle, such as two members that swap values, are refused, and so is a member that takes the value of another member that keeps it or is removed; each message gives two plans to make the change, each planned and applied before the next. When the first plan removes a member and you answer `--delete`, a required column cannot keep its rows: delete them, or set them to a value the enum keeps, before that plan applies.
- On Postgres and SQLite, fields of value objects are subjects too, named through their own value object (`GeoPoint.lat`, never a path from a model). Each statement acts on every column that holds the value object, in a list or nested in another value object:
  - `--rename GeoPoint.lat:GeoPoint.latitude` renames the key in every object (`this.renameStoredKey(...)`).
  - `--delete GeoPoint.lng` removes the key from every object (`this.removeStoredKey(...)`).
  - An enum value inside a value object is asked about with the enum value: `--rename Status.ARCHIVED:Status.RETIRED` rewrites it at every path, and `--delete Status.DRAFT` sets an optional member to JSON `null` and takes the value out of a list.
  - `--backfill GeoPoint.country` (`migration plan` only) fills a field that becomes required: the plan writes `this.fillStoredKey({ ..., value: placeholder('GeoPoint.country:value'), field: 'GeoPoint.country' })`; write one JSON value there, self-emit, `db migrate` (which refuses while a placeholder is left). Self-emit fails with `CONTRACT.ARGUMENT_INVALID` when the field does not take the value: a wrong scalar type, an enum value outside its enum, a list element of another type, or an object without a required field. Without it `migration plan` refuses, naming `--backfill`; when the value object also lost a field, the refusal offers `--rename` of the lost field first, since the new field may be it renamed, and says `--delete` of the lost field still needs `--backfill`. `db update` asks about the lost field (`--rename` or `--delete`). `db update` fills a temporary value (`""`, `0`, `false`, `[]`) when the field's type takes it, and refuses a field such as a `DateTime`, which `""` is not.
- On Postgres and SQLite, a variant whose discriminator value changes, or that the contract removes, is asked about as the model:
  - `--convert Bug` rewrites the old value to the new one in the base table's discriminator column (`this.replaceStoredValue(...)`). It works on `db update` too, and the question offers it first.
  - `--rename Bug:Defect` of a variant whose value also changed rewrites the value the same way.
  - `--delete Bug` deletes the rows that hold the old value (`this.deleteRows(...)`), then drops a removed variant's own table or the columns only it used. On SQLite a deleted row that another table references fails the apply at `PRAGMA foreign_key_check`, except the rows of the variant's own table, which the plan deletes first (`cascade` on `deleteRows`).
- On Postgres, a variant's field that is renamed or removed while another variant's field keeps its column of the base table (`Bug.note` becomes `Bug.remark`, and `Chore.note` still stores `note`) is asked about as the field, `Bug.note`. No column is dropped, so the question is about the operation that clears the column in the variant's rows (`this.clearVariantColumn({ ..., variants: { discriminatorColumn: 'type', values: ['bug'] } })`). `--delete Bug.note` plans it, and leaves `Chore.note`'s values in place. `--rename Bug.note:Bug.remark` is refused, since a rename would move the chores' values too; to keep the bugs' values, write the change as a hand-written migration that copies them into the new column, as the refusal says.
- On MongoDB, the same subjects work on documents, with free factories in `migration.ts`:
  - Fields of value objects and embedded models: `--rename Address.street:Address.line1` writes `renameStoredKey({ collection, field, path: '$[*].street', to: 'line1' })` at every place the documents hold the type, through nesting, lists and embedded models; `--delete Address.street` writes `removeStoredKey(...)`. Renames that trade names or form a chain, a new required field under a name a rename moves away, and a rename onto a name the origin also stores, are refused: make the change as two changes to the contract, each applied before the next. A required field new inside one gets a temporary value (`fillStoredKey`), or `--backfill Address.zip` writes `fillStoredKey` with `value: placeholder('Address.zip:value')`, an aggregation expression (`{ $literal: '$5' }` stores the text `$5`).
  - Enum values: `--rename Status.A:Status.B` writes `replaceStoredValue(...)` in every field and key the enum types; `--delete Status.A` writes `removeStoredValue(...)`, which unsets it in an optional field and takes it out of lists. Where a required field holds it, the apply stops with `MIGRATION.PRECHECK_FAILED`, counts the documents and gives the edit that keeps them. Renames that trade values or form a chain are refused: make them as two changes to the contract, each applied before the next, first to values the enum does not use, then to the final ones. A boolean enum has no third value, so swap its values yourself in one update instead. MongoDB applies operations one at a time, and a re-run after a later operation stops would replace the values twice.
  - Variants: `--convert Bug`, or `--rename Bug:Defect` with a new value, writes `replaceStoredValue(...)` on the discriminator field; `--delete Bug` writes `deleteDocuments({ collection, filter: { type: 'bug' } })`. A plan where one variant takes a value another frees is refused for the same reason; make the change as two changes to the contract, each applied before the next.
- `--allow <Model>` (`db update` only) lets an operation that changes who can read or write the model's data run: one flag per operation, so on Postgres a policy drop and disabling row-level security on one model take `--allow User --allow User`.

```bash
pnpm prisma migration plan --name drop_legacy --delete Legacy
pnpm prisma db update --db $DATABASE_URL --rename Profile:User --delete Legacy --allow User
pnpm prisma migration plan --name tidy_points --rename GeoPoint.lat:GeoPoint.latitude --delete GeoPoint.lng
pnpm prisma db update --db $DATABASE_URL --convert Bug
```

In a terminal the command asks each question in turn; type `delete`, `allow`, or `rename <subject>:<new name>`. Where nobody can answer (CI, `--no-interactive`, `--yes`), it fails with `CLI.CONSENT_REQUIRED`; read `meta.unanswered[]` or the `nextActions`, decide what each subject means, and re-run with those flags. `--confirm` and `--yes` answer none of these questions. Don't reach for `--delete` by reflex: if the model or field was renamed, `--rename` keeps its rows.

`db migrate` does *not* ask: whatever the package contains runs, so review the plan or call `migration show` before `db migrate`.

## Common Pitfalls

1. **Using `db update` on a database that changes only through migrations, such as production.** The change leaves no migration history. Use `migration plan` + `db migrate`. A shared development or staging database is fine. A database whose change policy says `["migrate"]` refuses it; do not edit the ref or pass `--permit-policy-change` to get past that.
2. **Skipping a data transform.** Leaving `placeholder(...)` in `migration.ts` makes the next `db migrate` throw `MIGRATION.UNFILLED_PLACEHOLDER`. Fill every placeholder slot and self-emit.
3. **Editing `ops.json` directly.** It's the canonical artifact, not the authoring source. Edit `migration.ts`, then self-emit.
4. **Forgetting to self-emit after editing `migration.ts`.** The next `db migrate` runs the stale `ops.json`, without your edit and without a warning. Always self-emit.
5. **Routine `db verify` after a successful `db update` or `db migrate`.** Redundant on the happy path — reserve `db verify` for drift diagnosis (manual edits, restore, failed `db migrate`).
6. **Aggregate `check` closure in Postgres `this.dataTransform`.** Returning `count(*)` or `bool_and(...)` breaks the precheck/postcheck contract — both sides resolve to constants. Use a rowset shape: `select('id').where(<violation>).limit(1)`.
7. **The wrong contract in `this.dataTransform`.** Keep `this.endContract` (the migration's hydrated contract view) as the first argument of `this.dataTransform` and build the queries with `postgres({ contract: contractFromJson<End>(endContract) }).sql`. Passing the raw imported `endContract` JSON fails at self-emit with `RUNTIME.NAMESPACE_UNKNOWN` (its namespaces are not materialised as Postgres schemas); passing a query plan built over a contract with a different `storageHash` fails with `MIGRATION.DATA_TRANSFORM_CONTRACT_MISMATCH`.
11. **Calling Postgres operations as free functions.** `addColumn('public', 'user', {...})` does not exist as an import; the operations are `this.addColumn({ schema, table, column })` and friends on the `Migration` base class, with `col(...)` building the column. Only `col`, `rawSql`, `placeholder`, `Migration`, and `MigrationCLI` are imported.
8. **Renaming a model or field without a statement.** The planner cannot tell a rename from a drop and a create, so without a statement it plans a destructive drop+add. State the rename on the command line: `migration plan --name <slug> --rename User:Person --rename Person.email:Person.emailAddress`, or the same `--rename` flags on `db update`. A field is named through its model as the new contract names it. The planner then renames the table or column and the constraints and indexes named after it; on MongoDB it renames the collection, and the field in every document that holds it (only in that variant's documents for a variant's field). On MongoDB a field is named by its name in the contract, as on SQL: `id @map("_id")` is `User.id`. A statement that keeps the stored name, such as `--rename User.name:User.title` where both are stored as `display_name`, plans nothing; one that changes it renames the field in the documents. A model or field whose name stays and whose `@@map` or `@map` changes needs no statement, on MongoDB as on SQL (see pitfall 16).
9. **Planning with no `db` ref and no `--from` in a project that already has migrations.** The origin falls through to the empty database, which would make the plan a full-create migration; `migration plan` refuses with `MIGRATION.PLAN_ORIGIN_UNKNOWN` rather than writing it. Pick the exit that matches your intent — the error lists them, and `references/migration-model.md` § *The trap* explains which to choose.
10. **Hand-authoring `migration.ts` from a blank file, or rewriting the rendered import line.** Migration files are framework-rendered — let `prisma migration plan` (or `migration new`) render the package, then fill the holes the framework leaves for you (or add operations to the empty `operations` getter in a `migration new` scaffold). Leave the rendered migration import path alone (`@prisma/orm-postgres/migration`, `@prisma/orm-sqlite/migration`, or `@prisma/orm-mongo/migration`) and add extra migration helper symbols to that line rather than rewriting it; additional imports needed for data-transform queries (`@prisma/orm-postgres/runtime` and `@prisma/orm-postgres/static` on Postgres, `@prisma/orm-mongo/query-ast/execution` on Mongo) go alongside it.
12. **Replaying migrations onto a database that is already ahead.** `db migrate` on a database with no contract signature runs every migration, skipping operations already applied. When the database is already past a migration (it has `x int8` where the migration adds `x int4`), the run stops at that migration's precheck with `MIGRATION.PRECHECK_FAILED`. Adopt such a database with `prisma db sign` (after `contract infer` if needed), not by replaying history.
13. **Running Prisma 7 `migrate` commands against Prisma 8.** Each one answers `CLI.V7_COMMAND` with its Prisma 8 command: `migrate dev` is `contract emit`, `migration status` (which prints the `migration plan` that takes the database to the new contract), running that `migration plan`, then `db migrate`; when migrations on disk already lead to the new contract, `migration status` prints no plan, so skip that step and run `db migrate`; `migrate deploy` is `db migrate`; `migrate reset` has no equivalent, because Prisma 8 has no reset: `db update` brings the database to the contract instead, asking before it loses data, but it keeps existing rows and runs no seed steps or data transforms (a database that changes only through migrations is moved with `db migrate`); `migrate status` is `migration status`; `migrate diff` is `db update --dry-run`, or `migration plan` to write a migration package; `migrate resolve` is `db sign <migration>`, which moves the database's contract signature to that migration after checking its schema, but leaves `migration status` without an applied mark. While Prisma 7 still owns the migrations, install Prisma 7's CLI with `npm install --save-dev @prisma/prisma7@7` and run every one of them except `migrate diff`, whose replacement only reads, as `prisma7 migrate <command>` instead; `migrate resolve` runs as `prisma7 migrate resolve --applied <migration>`.
14. **Changing rows outside a data transform.** A `rawSql` step that inserts, updates or deletes rows, except in a migration that changes only rows on SQLite or MySQL, or a Postgres transform whose query comes from `db.raw.sql` or contains `fns.raw`. Write it in a `dataTransform` (with a `check` on Postgres and Mongo); on Postgres, build its queries with the SQL query builder. *Data changes go in a data transform* explains why. If the builder cannot express it, stop (see *When the SQL query builder cannot express the transform*).
15. **A data transform without `check` (Postgres, Mongo).** It runs `run` on every database, including those where the work is already done, and can never refuse bad data. Always write `check`.
16. **Passing a statement for a changed `@@map` or `@map`.** A model or field that keeps its name is the same model or field, so when only `@@map` or `@map` changes, `migration plan` and `db update` rename the table or column, and its constraints and indexes, with no question and no statement. This needs a snapshot of the contract the database is at, and a table whose control policy is `managed` in both contracts. Without a snapshot, the change is planned as a drop and a create and asked about, as before, except a table name whose only change is a capital first letter (`users` to `Users`): that is refused with `MIGRATION.TABLE_NAME_CASE_CHANGED`, whose message gives the steps to rename the table; for a table that is not `managed`, nothing is renamed, and the plan is what that control policy allows. `--rename User:User` is refused with `MIGRATION.STATEMENT_INVALID`, and a `--delete User` left in a script from earlier releases fails with `CLI.CONSENT_UNUSED`. To get an empty table under the new name instead, remove the model in one change and add it back in a second. A rename the planner cannot order is refused with `MIGRATION.PLANNING_FAILED`: two models or fields that swap tables or columns, a chain where one moves to a name another frees, a model that takes the table of a removed one, and a rename statement that moves something into the old name. The message gives two plans through a name nothing uses (`prisma_swap_<name>`), or, for a takeover, a first plan that removes the model or field holding the name; follow it. One swap is not refused by `migration plan`: when two tables or columns of the same shape swap names and nothing else changes, the storage does not change, so `migration plan` reports no change and writes nothing, and the rows are then read as the other model's; `db update` refuses it. Make such a swap through a name nothing uses in the same way. The table is renamed only when everything stored in it moves, so a variant that gains or loses a table of its own is still asked about, as a data migration. MySQL plans no renames, so there a changed `@@map` is still a drop and a create. MongoDB does the same with collections, document keys (in every place an embedded model is stored) and enum stored values. Its operations run one at a time with no transaction, so it also refuses enum values that shift along a chain, and `--rename` of a model whose collection another model shares; each message gives its route.

## What Prisma 8 doesn't do yet

- **Runtime-apply migrations.** Prisma 8 doesn't apply pending migrations from your app's startup code (the "Drizzle pattern" for serverless / edge). Workaround: run `prisma db migrate` from your deploy pipeline before the app starts. If you need runtime-apply built-in, file a feature request via the `references/feedback.md` skill.
- **Seeds-as-first-class.** Prisma 8 doesn't ship a `prisma db seed` equivalent. Workaround: write a TypeScript script that imports your `db` instance and runs your setup queries; invoke it from `package.json`'s scripts. If you need first-class seeding, file a feature request via the `references/feedback.md` skill.
- **Migration squashing.** Prisma 8 doesn't squash older migrations into a baseline. They accumulate; for very large histories, manual baseline-and-truncate is the path. If you need built-in squashing, file a feature request via the `references/feedback.md` skill.
- **Renames beyond models, fields, namespaces, enum values and value object fields.** `--rename` covers models and fields on Postgres, SQLite and MongoDB. On Postgres it also moves a model to another namespace and renames a namespace (not on MongoDB or SQLite). On Postgres, SQLite and MongoDB it also renames enum values, fields of value objects and variants. It does not rename value objects or native Postgres enum values, and MongoDB refuses enum value swaps and chains (make them as two changes to the contract, each applied before the next). Swaps and chains of table and column names, and swaps of enum stored values, are refused on Postgres and SQLite too, with the same two-plan route; chains of enum stored values are planned there. On MongoDB it also refuses `_id`, a field whose stored name contains `.` or starts with `$`, and a time-series collection; each refusal (`MIGRATION.PLANNING_FAILED`) says what to do instead. MongoDB itself accepts such a stored name, but an update reads `.` as a path into embedded documents and `$` as an operator, so the plan cannot rewrite the field: a type change of it is refused the same way, and a removal or a new required value is not written, so the validator change's document check stops the apply while documents do not fit. If you need one of these, file a feature request via the `references/feedback.md` skill.
- **Some data transforms (Postgres).** The SQL query builder cannot yet insert rows from a select ([prisma/orm#30488](https://github.com/prisma/orm/issues/30488)) or set a column from a subquery or a joined table ([prisma/orm#30489](https://github.com/prisma/orm/issues/30489)). There is no workaround inside a migration: stop and let the user decide (see *When the SQL query builder cannot express the transform*).
- **Contract checks for SQLite and Mongo data transforms.** SQLite's `dataTransform` takes a SQL string and Mongo's takes commands; nothing checks either against a contract. Workaround: write `run` so it is safe to run again, and review it by hand. If you need a checked form, file a feature request via the `references/feedback.md` skill.

## Graph and history commands

After planning or applying, you can inspect the migration graph offline:

- `pnpm prisma migration list` — enumerate all on-disk migrations, rendered as a graph tree. Supports `--legend` (print the glyph key), `--ascii` (pipe-safe glyphs), and `--json`.
- `pnpm prisma migration log --db $DATABASE_URL` — flat chronological table of applied migrations, read from the live DB. Supports `--ascii` and `--json`.

For the full graph topology: `pnpm prisma migration graph` (also supports `--legend`, `--ascii`, `--dot`, `--json`).

## `@@control` and DDL scope

Objects whose `@@control` policy excludes them from Prisma 8's managed surface are omitted from planned DDL. The four policies are: `managed` (Prisma plans and applies DDL), `tolerated` (Prisma creates it when it is missing, and never alters or drops it), `external` (no DDL; `db verify` fails when it is missing or lacks something the contract declares, or has it in another form; on MongoDB the contract then declares no validator, so any validator passes, also none), `observed` (no DDL; `db verify` warns when it is missing or differs, and never fails). On an `observed` table, `db verify` reports what the contract does not declare, such as an extra column or row-level security policy, only with `--strict`, as a warning. Declare `@@control(managed|tolerated|external|observed)` in your schema, or, on MongoDB, `controlPolicy` in a TypeScript contract; see `references/contract.md` and [`packages/2-sql-family/2-authoring/contract-psl/README.md`](https://github.com/prisma/orm/blob/main/packages/2-sql-family/2-authoring/contract-psl/README.md) for authoring syntax.

## Telemetry

The CLI collects anonymous usage data by default. To opt out, set `PRISMA_DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1` in your environment. See [`docs/Telemetry.md`](https://github.com/prisma/orm/blob/main/docs/Telemetry.md) for the full opt-out reference.

## Checklist

- [ ] Contract emitted (`contract.json` + `contract.d.ts` current).
- [ ] Chose the right path: `db update` (a database whose history does not need to be kept) vs `migration plan` + `db migrate` (a change others will receive, or a database that changes only through migrations).
- [ ] For `migration plan`: confirmed the output's `from:` line names the intended origin — not `(baseline)` over an existing graph (`references/migration-model.md`).
- [ ] For `migration plan`: ran `migration show <dir>` to review before `db migrate`.
- [ ] Filled every `placeholder(...)` in `migration.ts` (if any). On Postgres: SQL query builder queries over the end contract, keeping `this.endContract` as the first argument of `this.dataTransform`. On SQLite and Mongo: the forms in *What each target checks*.
- [ ] `check` closures are rowset queries, not scalar aggregates.
- [ ] Every insert, update and delete is in a `dataTransform` (or, when a migration on SQLite or MySQL changes only rows, in a `rawSql` step with an `invariantId`), with a `check` on Postgres and Mongo; on Postgres its queries come from the SQL query builder, not `db.raw.sql` or `fns.raw`.
- [ ] Every other `rawSql` step you wrote is DDL that no operation factory expresses, with a precheck and a postcheck that test the live schema.
- [ ] Self-emitted (`node <package dir>/migration.ts`) after editing the TS.
- [ ] Ran `db migrate` (or `db update`) and saw it complete.
- [ ] Used `db verify` only when diagnosing drift — not as a routine post-apply step.
- [ ] Did NOT use `db update` on a database that changes only through migrations, such as production, and did NOT reset or drop any database to fix a migration problem.
- [ ] Did NOT edit `ops.json` directly.
- [ ] Answered each data-loss question deliberately: `--rename` for a rename, `--delete` only for data that may go, `--allow` only for an access change that is meant.
