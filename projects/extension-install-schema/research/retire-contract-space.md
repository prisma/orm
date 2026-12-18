# Retiring a contract space when its extension is removed: research

Read-only research. Read in full: ADR 212 (Contract spaces), the rule `.agents/rules/never-change-the-framework-domain.mdc`. Read in part: ADR 339 (headings), `docs/architecture docs/subsystems/7. Migration System.md` (sections "Contract-reference grammar", "Per-space planner / runner / verifier", "Contract-space aggregate", "Database Schema", "db init", "db update", "Multi-Service Namespacing", "Statements"). Paths below are relative to the repository root; `MS` means the Migration System doc, `CLI` means `packages/1-framework/3-tooling/cli/src/control-api/operations`, `MT` means `packages/1-framework/3-tooling/migration/src`.

## Facts

### 1. How the aggregate is built, and what a pinned directory holds

- The loader loads every valid directory under `migrations/` as an extension space, whatever `extensions` says. `loadExtensionSpaces` lists the directories, drops `app`, filters valid ids and sorts them (`MT/aggregate/loader.ts:134-152`). Each space gets its packages, refs, head ref and a lazily read contract (`loader.ts:154-192`). So a directory for a removed extension is already loaded as a full space, with its graph and contract.
- Whether that directory is allowed is a judgement made afterwards. `layoutViolations` reports `orphanSpaceDir` for a loaded extension space not in `declaredExtensions` (`MT/aggregate/check-integrity.ts:193-212`). The code calls it `orphanSpaceDir`; ADR 212 calls it `orphanPinnedDir` (ADR 212, "Verifier integrity checks" table). `migration check` reports it as `MIGRATION.CHECK_ORPHAN_SPACE_DIR` (`packages/1-framework/3-tooling/cli/src/utils/integrity-violation-to-check-failure.ts:82-85`).
- `buildContractSpaceAggregate` runs `checkIntegrity({ declaredExtensions, checkContracts: true })` and refuses (`CLI/contract-space-aggregate-loader.ts:386-410`). Layout violations are checked first and refused as `MIGRATION.CONTRACT_SPACE_LAYOUT_VIOLATION`, with the advice "declare its extension in `extensions` or remove `migrations/<space>/`" (`contract-space-aggregate-loader.ts:113-155`).
- What the pinned directory holds today: `refs/head.json` and the migration directories. The head contract is not in the space directory; it is in the shared store `migrations/snapshots/<hash>/contract.{json,d.ts}`, keyed by the head ref's hash (MS, "Pinned per-space artefacts on disk": "An extension space no longer pins its own `contract.json` / `contract.d.ts` copy at its root"; `MT/emit-contract-space-artifacts.ts:61-93` writes the snapshot and `head.json` only). ADR 212's "On-disk layout" still shows a pinned `contract.json`; that part is out of date.
- Is the contract a signature records available by hash? Yes, when the store has a snapshot for that hash. The extension head is read via `readContractSnapshotJson(migrationsDir, headRef.hash)` (`loader.ts:262-282`), and every graph node resolves through the same store (MS, "Contract resolution through the snapshot store"). The seed phase writes the snapshot of every contract a shipped migration ends at (`CLI/contract-space-seed-phase.ts`, doc comment step 4). The snapshot store sits outside `migrations/<space-id>/`, so deleting the space directory does not delete it.
- `gatherDiskContractSpaceState` (`MT/gather-disk-contract-space-state.ts`) and `verifyContractSpaces` (`MT/verify-contract-spaces.ts:192`) have no production caller in `packages/*/src`; only their tests use them. `detectSpaceContractDrift`, named in ADR 212, was not found in any source file (it appears only in `packages/9-public/*/api-breaks.json`). The live checks are `checkIntegrity` (above) and `verifyMigration` (below).
- Ownership oracle: `declaresEntity` asks every space of the aggregate (`MT/aggregate/aggregate.ts:359`). A space loaded from a leftover directory would therefore still "own" its entities, and the app planner would leave them alone.

Answer to the question: yes. A directory for a space no longer in `extensions` is already loaded with everything needed to plan from: its graph, its head ref, and its head contract from the snapshot store. Only the integrity refusal stops commands from using it.

### 2. How each command treats extension spaces today

| Command | Loads aggregate with | Extension spaces | Orphan signature row |
|---|---|---|---|
| `db init`, `db update` | `buildContractSpaceAggregate` (`CLI/db-run.ts:256`), so an orphan directory is refused first | Walk the space's graph from its signature to its head (`resolveRecordedPath`, `MT/aggregate/planner.ts:114-142`); app space is planned from the diff (`db-run.ts:426-437`, `ignoreGraphFor: app`) | Refused in apply mode only (`db-run.ts:357-372`, `detectOrphanSignatures` at `db-run.ts:873-912`) |
| `db migrate` | `buildContractSpaceAggregate` (`CLI/migrate.ts:211`) | Replay-only graph walk for every space (`migrate.ts:150-174`) | Not checked: `migrate.ts` has no orphan check; the row stays |
| `db verify` | `buildContractSpaceAggregate` (`CLI/db-verify.ts:136`) | Signature compared with head ref (`MT/aggregate/verifier.ts:166-192`) | Reported as `orphanSignature` (`verifier.ts:194-202`, `CLI/signature-check-failures.ts:46-51`) |
| `db sign` | `buildContractSpaceAggregate` (`CLI/db-sign.ts:150`) | Signed from contract after a lenient schema check (`db-sign.ts:281-294`) | Ignored: only aggregate spaces are signed; the row is neither reported nor removed |
| `migration plan` | Both loaders (`CLI/migration-plan.ts:686`, `:863`) | Seed phase writes pinned files from descriptors | Not applicable (offline) |
| `contract emit` | Seed phase only | Writes snapshot, `head.json` and missing packages for declared extensions (`contract-space-seed-phase.ts:68-140`) | No removal step found |

So today, removing an extension without deleting its directory fails every database command with `CONTRACT_SPACE_LAYOUT_VIOLATION`. The `orphanSignature` error is reached only after the user also deletes the directory.

Constraints in the docs:

- Extension spaces are walked, not diffed, "because a plan synthesised from the contract alone cannot express what an extension's migrations create, such as functions and operators" (ADR 212, "db init and db update: planning each space"; MS "db init"). A diff from a space's last contract to nothing drops only what that contract declares.
- `db migrate` "replays serialized edges" and never introspects (MS "db update": "Unlike `db migrate`, which replays serialized edges").
- `@empty` is only an origin: "Nothing else can be a `--from`, and `@empty` cannot be a `--to`" (MS line 177). `migration ref set` refuses it with `MIGRATION.REF_SET_EMPTY_SENTINEL` (MS line 747). `EMPTY_CONTRACT_HASH` is the string `'empty'`, "a human-readable signature, not a real SHA-256 hash" (`MT/constants.ts`). No `Contract` object has that hash.
- The repo is the only input at apply time: apply and verify "never import an extension descriptor module" (ADR 212, "What apply-time does not need").
- ADR 212 property 2: "The set of signature rows must equal the set of loaded spaces" (ADR 212, "Contract signature schema gains a `space` column").
- One project per database: "two services with independent application contracts cannot share a database" (MS "Multi-Service Namespacing"). A row for a space this project does not declare can only be this project's leftover.
- ADR 212's "Non-goals (deferred)" records the current position: "No command removes a contract space"; removing by hand "is safe only when nothing in the application's own contract or database depends on objects the space installed, or the application declares those objects itself."

Which commands could carry a retirement:

- `db update`: yes, at apply time. It introspects, allows destructive operations, and asks data-loss questions, including for extension spaces' destructive operations (MS "Questions before an apply").
- `db init`: it is additive only (MS "db init"), so it could remove a row but not drop anything.
- `db migrate`: only through something recorded on disk. It has no introspection and plans nothing.
- `db sign`: it could remove the row, as it writes signatures without migrating. It drops nothing by design.

### 3. Signature and ledger interfaces

Framework (`packages/1-framework/1-core/framework-components/src/control/control-instances.ts`, `ControlFamilyInstance`):

- Read: `readSignature` (`:97-100`), `readAllSignatures` (`:117-119`), `readLedger` (`:131-134`).
- Write: `signSpaces` (`:73-81`) only. There is no delete or remove method.

Family and target (the migration runners call these, not the framework interface):

- SQL: `SqlControlAdapter` in `packages/2-sql-family/9-family/src/core/control-adapter.ts:106-184` has `readAllSignatures`, `insertSignature`, `initSignature` (upsert), `updateSignature` (compare-and-swap), `writeLedgerEntry`, `lockSignature`. The SQL family instance exposes `initSignature` and friends (`packages/2-sql-family/9-family/src/core/control-instance.ts:298-300`). Implementations: Postgres `packages/3-targets/postgres/2-adapter/src/core/control-adapter.ts:514-760`; MySQL and MariaDB `packages/3-targets/mysql/1-mysql/2-adapter/src/core/migrations/control-adapter.ts:141-283`; SQLite `packages/3-targets/sqlite/2-adapter/src/core/control-adapter.ts:275-561`. None deletes a row.
- MongoDB: `PrismaCollectionOperations` in `packages/2-mongo-family/9-family/src/core/control-adapter.ts:28-56` has `readSignature`, `initSignature`, `updateSignature`, `writeLedgerEntries`. No delete.
- Ledger: append-only on every target (MS "Migration Ledger": "An append-only table"). A retirement can be recorded as an ordinary ledger entry, from the last hash to `empty`. No ledger change is needed.

So deleting a row needs new methods on the SQL family adapter and family instance (`packages/2-sql-family`), on `PrismaCollectionOperations` (`packages/2-mongo-family`), and in the four target adapters. None of these files is in `packages/1-framework`. Whether a framework interface also changes depends on how the CLI tells the family to delete (point 5).

An existing framework concept already says that no row means the empty contract. `contractHashAtSignature`: "The contract hash a database is at: its signature's storage hash, or the empty contract when it has no signature" (`MT/aggregate/signature-types.ts:20-25`). `resolveRecordedPath` starts from `EMPTY_CONTRACT_HASH` when there is no row (`MT/aggregate/strategies/resolve-recorded-path.ts:123`).

### 4. Runner

- Per-space inputs are built in `CLI/run-migration.ts:362-384` (`space`, `plan`, `destinationContract`, `migrationEdges`, …) from the planner's `PerSpacePlan`. The order is `spacesInApplyOrder`: extensions, then app (`MT/aggregate/aggregate.ts:303-307`).
- The framework type is `MigrationRunnerPerSpaceOptions` (`packages/1-framework/1-core/framework-components/src/control/control-migration-types.ts`, around lines 760-798).
- Postgres runner, per space (`packages/3-targets/postgres/1-target/src/core/migrations/runner.ts`):
  - It refuses unless `plan.destination.storageHash === destinationContract.storage.storageHash` (`:222-226`, `:954-965`).
  - It checks the existing row against `plan.origin` (`:239-240`, `:907-950`).
  - It applies the operations and verifies the schema only for the app space (`:258-280`).
  - It then upserts the signature: `initSignature` when there is no row, otherwise a compare-and-swap `updateSignature` (`:294`, `:989-1030`).
  - It writes ledger entries (`:1055-1065`).
- SQLite (`runner.ts:212`, `:951-980`), MySQL (`runner.ts:538-540`) and MongoDB (`mongo-runner.ts:2372-2378`, `:2450`) do the same.
- No runner or target refers to `EMPTY_CONTRACT_HASH` (a grep over `packages/3-targets`, `packages/2-*` and `packages/1-framework/1-core` found none).

A space whose destination is the empty contract therefore fails today in three places:

- There is no destination `Contract` object whose hash is `'empty'`, so the destination check refuses it. The SQL `emptyContract()` helper builds a real contract with a computed hash, and it lives in SQL authoring (`packages/2-sql-family/2-authoring/contract-ts/src/config-types.ts:152-183`).
- The runner would write a row with hash `'empty'` instead of deleting the row. That row would then be an orphan again.
- On MySQL and MongoDB, the per-space schema check would have to accept an empty contract.

### 5. Framework files the proposal touches

The rule defines the framework domain as "the contract's types, the control and migration vocabulary (`1-core/framework-components`), and the interfaces families and targets implement". It forbids adding a concept or changing what one means.

Files in `packages/1-framework` that any form of retirement must change:

| File | Change | New concept? |
|---|---|---|
| `MT/aggregate/check-integrity.ts` | Stop reporting a leftover directory as `orphanSpaceDir`; treat it as retiring | No new type needed if "retiring" = loaded space not in `declaredExtensions`. Changes a judgement only |
| `CLI/contract-space-aggregate-loader.ts` | Stop refusing that case; rewrite the advice | No |
| `MT/aggregate/planner.ts` (+ `planner-types.ts` if a strategy name is added) | Plan a retiring space | Uses existing pieces (`planFromDiff` with `fromContract`, ownership oracle). A strategy name such as `'retire'` in `PerSpacePlan.strategy` is a new value in migration-tools, not in framework-components |
| `CLI/db-run.ts` | Replace `detectOrphanSignatures` refusal | No |
| `CLI/migrate.ts` | Retire in `db migrate` | No, if planned from what is on disk |
| `MT/aggregate/verifier.ts`, `CLI/signature-check-failures.ts`, `CLI/db-verify.ts` | Report a retiring space's row as pending, not as an orphan | No |
| `CLI/db-sign.ts` | Optional: remove rows of retiring spaces | No |
| `CLI/run-migration.ts` | Pass the retirement to the runner | Depends on the next row |
| `packages/1-framework/1-core/framework-components/src/control/control-migration-types.ts` (`MigrationRunnerPerSpaceOptions`, `MigrationRunner`) or `control-instances.ts` (`ControlFamilyInstance`) | Tell the family to delete a row | **This is the framework-domain question.** Option (a): a new method such as `forgetSpaces` on `ControlFamilyInstance`. That is a new operation on a framework interface. Option (b): reuse the runner unchanged, with `plan.destination.storageHash === 'empty'` meaning "delete the row". No new field, but it changes what the runner's destination means. Today runners never see that sentinel, and `@empty` is documented as never a destination (MS line 177). Either option must go to Will under the rule. Option (b) names an existing concept (`contractHashAtSignature`: no row means the empty contract), which is the rule's one allowed kind of change; option (a) adds an operation |

Everything under `packages/1-framework/3-tooling` is orchestration. Recent pull requests change it routinely (for example #31468, #31456 and #31446 touch `CLI`). It adds no concept as long as no new exported type is needed.

### 6. Alternatives with existing machinery

- `db sign` today ignores rows of unknown spaces. It signs only `spacesInApplyOrder(aggregate)` (`CLI/db-sign.ts:281-294`) and never reads `orphanSignatures`.
- If the leftover directory is removed, the space is no longer in the aggregate, so no space owns its entities. The app space's diff planner under a destructive policy keeps "a table no space owns" as an extra to drop (`packages/3-targets/postgres/1-target/src/core/migrations/planner.ts:335-357`, `retainUnownedExtras` at `:1194-1220`). The planner can drop an unowned database extension too (`issue-planner.ts:181`, `dropExtension`). So `db update` would already plan drops for a removed pack's objects, with data-loss questions.
  - The scope of that introspection is the namespaces the aggregate declares (`db-run.ts` calls `introspect` with `collectAggregateNamespaces`). I did not check end to end whether a schema only the removed pack declared would be introspected. Not verified.
  - `public` is never removed (MS "Statements").
- `db migrate` and offline `migration plan` see none of this, because offline planning diffs app contracts only.
- Dropping only "when nothing is left in the database" cannot be checked for objects a pack's migrations create outside its contract. The verifier is "symmetrically blind" to them (ADR 212, "IR vocabulary boundary"). The packs in this repository declare everything they create (pgvector's migrations only `CREATE SCHEMA public` and `CREATE EXTENSION vector`, `packages/3-extensions/pgvector/migrations/*/ops.json`). CipherStash on EQL v3 "declares nothing" (ADR 212, "The CipherStash example is historical").

### 7. MongoDB, MySQL, SQLite

- Extension packs with a `contractSpace` in this repository are all PostgreSQL: pgvector, PostGIS, citext and Supabase (`packages/3-extensions/*/src/exports/control.ts`, `targetId: 'postgres'`; `supabase/src/pack/index.ts:27-32`). The example monorepo packages are also PostgreSQL (`examples/multi-extension-monorepo/packages/audit/src/control.ts:60-65`).
- MySQL, SQLite and MongoDB carry only their Prisma contract space on the target descriptor (`packages/3-targets/{mysql/1-mysql,sqlite,mongo}/1-target/src/core/migrations/control-target.ts`).
- The Mongo family descriptor type allows an extension `contractSpace` (`packages/2-mongo-family/9-family/src/core/control-types.ts:24`), but no Mongo extension pack ships one. No MySQL or SQLite extension pack with a contract space was found.
- What differs: MySQL, MariaDB and MongoDB apply one space at a time and write each signature after that space's schema check (ADR 212, "Apply-time atomicity"). A retirement there is not atomic with the rest of the apply. Running the command again must finish it.

### 8. Tests that cover orphans today

- `test/integration/test/cli.db-init.contract-space-verifier.test.ts:27` and `cli.db-update.contract-space-verifier.test.ts:25`: "rejects when an orphan signature row exists for a space not in extensions (AC-13)".
- `packages/1-framework/3-tooling/cli/test/control-api/db-init.test.ts:94-99`: "refuses a row of a space nothing declares".
- `packages/1-framework/3-tooling/cli/test/control-api/signature-check-failures.test.ts`, `db-verify-signature-advice.test.ts`.
- `packages/1-framework/3-tooling/cli/test/control-api/map-integrity-violations.test.ts:114`, `:134-137` (`orphanSpaceDir` advice).
- `packages/1-framework/3-tooling/cli/test/orm/cross-consumer-integrity.test.ts:157`, `migration-check-multi-space.test.ts:166`.
- `packages/1-framework/3-tooling/migration/test/aggregate/loader.test.ts:393-411`, `aggregate/verifier.test.ts:195-213`.
- `packages/1-framework/3-tooling/migration/test/verify-contract-spaces.test.ts:164-193` and `gather-disk-contract-space-state.test.ts`. These test helpers with no production caller.

## Recommendation (my view, not established fact)

What the proposal gets right:

- The space's last contract is on disk, through the snapshot store.
- A leftover directory is already loaded as a space.
- "No row" already means "at the empty contract".
- One project per database makes it safe to delete rows the project no longer declares.

What is wrong or unsupported:

1. "Moves to the empty contract … in the same apply" does not fit the runner as it is. The empty contract is a sentinel string, not a `Contract`. The runner requires a destination contract with that hash. It upserts a row rather than deleting one. And `@empty` is documented as never a destination. Making it work means either a new framework method or a change to what the runner's destination means. Both fall under the framework rule and need Will before building.
2. Planning the drops from the last contract contradicts why extension spaces are walked, not diffed. It removes only what the contract declares. For a pack whose migrations install undeclared objects it silently leaves them behind while claiming the space is retired.
3. It cannot run in `db migrate`, the production path, unless something is recorded on disk. Retirement that only `db update` performs would leave production with the orphan row, which is the problem Will raised.

Simplest design consistent with the model:

- Removing an extension from `extensions` while its directory is still under `migrations/` marks the space as retiring. Today this state is an error. It is visible in the repository, so every environment sees it without the extension package installed.
- Every command that writes signatures (`db init`, `db update`, `db migrate`, `db sign`) deletes the signature row of a retiring space in its normal signature write, under the same lock and, on PostgreSQL and SQLite, in the same transaction. This is "forget", not "drop".
- `db verify` reports a retiring space's row as pending, like a signature behind its head, not as a permanent orphan. It reports no row as fine.
- Dropping the pack's objects stays the application's job, as with any other object nobody declares:
  - `db update` already plans drops for unowned extras, with data-loss questions, once the retiring space stops counting as an owner;
  - for `db migrate`, the user records an app migration (for example with `dropExtension`), or declares the object in the application's contract to keep it. ADR 212's deferred note already describes these outcomes.
- When every database has forgotten the space, the user deletes the directory. A directory with no row anywhere is harmless.
- Framework impact: the checks and orchestration in `packages/1-framework/3-tooling` change, which is routine. The only framework-domain question is how the CLI tells the family to delete a row. I recommend a `forgetSpaces`-style method beside `signSpaces` on `ControlFamilyInstance`, because it does not change what the runner's destination means. It still adds an operation to a framework interface, so raise it with Will, naming `control-instances.ts`, before building. Each family implements it with a new delete on its adapter (`packages/2-sql-family`, `packages/2-mongo-family`, and the four target adapters).
