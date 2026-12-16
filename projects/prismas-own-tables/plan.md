# Prisma's own database tables: plan

The design is in [design.md](design.md), with what building it has changed in [amendments.md](amendments.md). Linear: [TML-3978](https://linear.app/prisma-company/issue/TML-3978).

**Purpose.** After this project no upgrade within Prisma 8 fails because of the tables Prisma keeps for itself in a user's database, and every name Prisma owns there is one we can keep for all of Prisma 8. It must merge before `8.0.0`.

**Done means.** A database created by the last release candidate is brought to the new tables with no manual step, shown by a test against a real PostgreSQL database. A fresh database gets the new names. No "marker" remains where a user or a tool can see it. Each other target is done or has a ticket that stands alone. Prisma Studio reads the new names.

Ten slices, one pull request each, in this order. PostgreSQL comes first because it is the only target that is generally available at `8.0.0`.

| Slice | State |
| --- | --- |
| 1. PostgreSQL: the `_prisma` contract space, applied first, and the schema renamed to `prisma` | Merged in [prisma/orm#31234](https://github.com/prisma/orm/pull/31234), together with slice 2, after prisma/orm#31203 |
| 2. PostgreSQL: split the marker into signatures and configuration | Merged into slice 1's branch by [prisma/orm#31242](https://github.com/prisma/orm/pull/31242), and into `main` with it |
| 3. Commands read the policies from the database's configuration | Merged in [prisma/orm#31287](https://github.com/prisma/orm/pull/31287). Spec: [slices/3-policies-path/spec.md](slices/3-policies-path/spec.md) |
| 4. Rename the concept from "marker" to "signature" | Merged in [prisma/orm#31297](https://github.com/prisma/orm/pull/31297). Spec: [slices/4-signature-rename/spec.md](slices/4-signature-rename/spec.md) |
| 5. SQLite, MySQL, MariaDB and MongoDB | SQLite merged in [prisma/orm#31317](https://github.com/prisma/orm/pull/31317). MySQL and MariaDB merged in [prisma/orm#31321](https://github.com/prisma/orm/pull/31321). Introspection on SQLite, MySQL and MariaDB leaves out Prisma 7's `_prisma_migrations`, as on PostgreSQL: merged in [prisma/orm#31424](https://github.com/prisma/orm/pull/31424). MongoDB merged in [prisma/orm#31429](https://github.com/prisma/orm/pull/31429), which also renames `CONTRACT.PRISMA_SPACE_BEHIND` to `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` with `spaceId` as its only payload, with its plan in [slices/5-other-targets/mongodb-plan.md](slices/5-other-targets/mongodb-plan.md). Spec: [slices/5-other-targets/spec.md](slices/5-other-targets/spec.md) |
| 6. Prisma Studio reads the new names | Done: [prisma/studio#1615](https://github.com/prisma/studio/pull/1615) reads `prisma`, released in Studio 0.37.0. Console (`prisma/pdp-control-plane`) still moves to that release |
| 7. Storing contracts becomes a feature every target can provide, with a setting | Merged in [prisma/orm#31437](https://github.com/prisma/orm/pull/31437). Spec: [slices/7-contract-store/spec.md](slices/7-contract-store/spec.md). The setting is `db.ledgerContracts`; PostgreSQL provides the contract store, other targets do not yet |
| 8. Where an extension pack's extension is installed | Not started. Design with the operator first |
| 9. Remove the contract signature fields no target uses | Merged in [prisma/orm#31434](https://github.com/prisma/orm/pull/31434). `ContractSignatureRecord` has only `storageHash`, `profileHash`, `updatedAt` and `invariants`, and `DATABASE_POLICIES_META_KEY` is gone |
| 10. Studio and the Console show a migration with no stored contract simply and consistently | Being built in prisma/studio and prisma/pdp-control-plane, by two sessions. Spec: [slices/10-studio-console/spec.md](slices/10-studio-console/spec.md). Becomes "Done" once both pull requests have merged |
| 11. Fix the defects recorded during the project | Merged in [prisma/orm#31450](https://github.com/prisma/orm/pull/31450). Fixes the advice after a failed first migration on a fresh database, the unreadable-snapshot warning, and the three copies of the reserved-name check. The duplicate ledger row from two racing commands is being designed |

## Slice 1. PostgreSQL: the `_prisma` contract space, applied first, and the schema rename

**Outcome.** The PostgreSQL target package carries a contract space named `_prisma`: a contract for Prisma's own tables and a first migration, authored the way pgvector's are. Commands that change a database bring this space up to date before they read anything else. The schema is named `_prisma`; a database with `prisma_contract` has it renamed. The statements that created the tables with `CREATE … IF NOT EXISTS` are gone on PostgreSQL. The tables keep the names `marker`, `ledger` and `contract` in this slice.

**Files.** [slices/1-postgres-own-space/spec.md](slices/1-postgres-own-space/spec.md).

**Writes** the decision record "each target has a contract space for Prisma's own tables" and the one on the `prisma` prefix, and updates the decision records on contract spaces and marker storage in place.

## Slice 2. PostgreSQL: split the marker into signatures and configuration

**Outcome.** `prisma.signatures` has one row per contract space: the hashes, when it was signed, the invariants. `prisma.config` has one row per database: the change policy and the data protection policy. The columns nothing writes are gone. The decision record that says the marker may hold the contract's JSON is corrected in place. Policies are read from and written to `config` by every command that reads or writes them today: the PostgreSQL adapter reads `config` and hands the policies to the framework on the application space's record, as `meta.policies`, so the framework does not change in this slice.

**Files.** [slices/2-postgres-signatures-config/spec.md](slices/2-postgres-signatures-config/spec.md).

**Builds on** slice 1's phase, which is what makes moving the policies safe: the tables are in their new form before any command reads a policy.

**For whoever prepares the release that contains slice 1:** its release notes must name the API breaks recorded in the `api-breaks.json` files of prisma/orm#31234 (the two removed PostgreSQL bootstrap builders, `markerLocation`'s type, `MarkerReadResult`'s new kind, the runner's new error code and `ControlClient`'s new method); the extension upgrade instructions under `upgrade-instructions/pending/prisma-tables-in-prisma-schema/` list them with what to do.

**Must ship in the same release as slice 1, and before `8.0.0`.** Every release finds the Prisma space's own row in the marker table before it knows which form the tables are in, so the table that holds that row, and its columns, cannot change after a release has written the row. If slice 1 ships first in a release candidate, slice 2's reader must also find the row where slice 1 left it.

## Slice 3. Commands read the policies from the database's configuration

**Outcome.** The framework gets a database's policies through a channel of their own, not from a field on the application space's marker record. Each target says where it stores them: PostgreSQL in `prisma.config`, the other targets in their marker's `meta.policies` until slice 5 moves them. A role that cannot see `prisma.signatures` gets an error from a policy read instead of the defaults, and a refused read of `config` says it is the policies that could not be read, not "the contract marker". Commands that do not use the policies, such as `db verify`, stop reading them, so they no longer need SELECT on `prisma.config`. Messages about the policies name where they are recorded: the corrupt-policies message, and the refusals (`MIGRATION.CHANGE_POLICY_FORBIDS` says "The marker records change: migrate" today).

**Why.** Slice 2 keeps the framework unchanged by having the PostgreSQL adapter present the `config` row as `meta.policies` on the application record. That field no longer exists in the database, the framework's messages name it, and slice 5 would have every target present the same made-up field.

**Starts with design, with the operator.** It changes framework interfaces: how commands, the runner's check under its lock and the sign path read the policies, and how the corrupt-policies error names its table. One option was sketched in slice 2's discussion: a family method that returns the recorded policies, which `databasePoliciesOf` and its callers read instead of the marker. Read ADR 320 and ADR 021 before proposing anything.

**Also in this slice.**
- A database with no application row reads as having the default policies on PostgreSQL, even when `prisma.config` records others, because the policies reach the framework on that row. With their own channel, the `config` row is read whatever the signatures hold.
- The `config` row gets one writer. Today the adapter and the runner each write it, the runner by raw SQL, and two names that serve only that (`RECORD_DATABASE_POLICIES_SQL`, `RELEASE_CANDIDATE_MARKER_TABLE`) are exports of the published `@prisma/orm-target-postgres`. Remove them, recorded as an API break.

**Order.** After slice 2, and before `8.0.0`: it changes interfaces a target author implements, and the corrupt-policies message would otherwise ship naming a field PostgreSQL does not have. Before slice 4 if their files overlap.

## Slice 4. Rename the concept from "marker" to "signature"

**Outcome.** `verifySignature`, `db verify --signature-only`, `CONTRACT.SIGNATURE_MISSING` and the other nine codes, the error fields, the `signature` object in `--json` output, every message, the glossary, the reference docs, the upgrade instructions with a step that rewrites user code, and the shipped skill. The types extension authors import are renamed with them. In prose the term is "contract signature".

**Order.** After slices 1 to 3, and after the two pull requests that touch signing ([prisma/orm#31203](https://github.com/prisma/orm/pull/31203), the one-time hash change, and [prisma/orm#31218](https://github.com/prisma/orm/pull/31218), capabilities by database version) have merged or their sessions have agreed an order, because this slice touches about 200 source files and 500 test files.

**Records for renamed codes.** A CI check (GA compatibility project 5) fails when an error code the last release could raise is gone, unless a record names it, its reason and its replacement. Each renamed `CONTRACT.MARKER_*` code gets such a record.

**Rides along.** The query aliases `__prisma_…` become `prisma_…`; the temporary names `prisma_swap…` already follow the rule. Nothing stored changes.

## Slice 5. SQLite, MySQL, MariaDB and MongoDB

**Outcome.** Each target carries its own `_prisma` space and uses `prisma_signatures`, `prisma_config` and `prisma_ledger`, and drops `_prisma_marker` and `_prisma_ledger` after moving their rows. Each first migration checks what it finds before adopting a table of those names, so a user's own `prisma_config` stops the command. MongoDB's `_prisma_migrations` collection is no longer used; its documents are moved. The decision record on MongoDB's migration state is updated in place.

**Known before starting.** MySQL's and MongoDB's runners check every space's schema, and their introspection hides Prisma's own tables by name, so the `_prisma` contract would fail its own check until that filter changes. SQLite changed a column default at `rc.15`, so its first migration accepts both. These targets are at Early Access; one that cannot be finished before `8.0.0` gets a ticket that stands alone.

**Done in the MySQL and MariaDB pull request,** from the review of the SQLite part: `bootstrapControlTableQueries` and `bootstrapSignQueries` are gone from `SqlControlAdapter`, and the SQL family's sign path creates no table; the Prisma-space error helpers that PostgreSQL and SQLite each held are in the SQL family, and each target passes where it keeps the tables.

**Still deferred,** from the same review:

- Fixed in slice 11: the next action "Follow the upgrade instructions" was shown even when the first migration of Prisma's tables stopped on a fresh database that was never upgraded.
- Being designed in slice 11: a second command racing the first can leave a duplicate `_prisma` ledger row for the first migration, on PostgreSQL, SQLite and MySQL alike, because a plan from the empty contract always runs. On MySQL it was seen live: two `applyInstalledContractSpace` calls started together both return `applied`, and `prisma_ledger` has two rows of the first migration. The investigation is in [slices/11-recorded-fixes/ledger-race.md](slices/11-recorded-fixes/ledger-race.md).
- Resolved in [prisma/orm#31429](https://github.com/prisma/orm/pull/31429): the `--json` payload of `CONTRACT.PRISMA_SPACE_BEHIND` had `situation: 'releaseCandidateSchema'`, a word for PostgreSQL's schema rename. The code is renamed `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` and its payload carries only `spaceId`, with no `situation`: every case is handled by running the project's usual command. MySQL and MongoDB no longer tell a migration of the Prisma contract space that stopped part way from one not yet run, as no other contract space does, and on MySQL a role that may not read `prisma_signatures` gets `CONTRACT.SIGNATURE_READ_FAILED`.
- On MySQL and MariaDB, a later release that adds a column to `prisma_config` or `prisma_ledger` must first make the runner write the Prisma space's row after each migration of that space. Otherwise a run that stops after the new column is added cannot be rerun: the first migration runs again and refuses Prisma's own table, since only `prisma_signatures` may have columns it does not know. ADR 339 states this under "No table vouches for another", and a test of the MySQL target's space (`prisma-tables-space.test.ts`) fails while any migration after the first names either table. When that change is made, remove that test and add a live test that adds a column to `prisma_ledger`, deletes the `_prisma` row and applies the space again.
- Fixed in slice 11: the check that refuses a contract declaring one of Prisma's table names existed three times, in PostgreSQL's `reserved-schemas.ts` and in SQLite's and MySQL's `reserved-tables.ts` with their runners' `ensureNoSpaceDeclaresReservedTable`.
- Resolved in slice 9: once MongoDB moved, no target wrote or read the fields `contractJson`, `canonicalVersion`, `appTag` and `meta` of the framework's `ContractSignatureRecord`, and only a CLI test helper used `DATABASE_POLICIES_META_KEY`. Slice 9 removed the four fields and the key, stopped MongoDB's adapter filling the fields, and changed the helper to keep the policies in the database's config, before `8.0.0` fixes the published framework types.

## Slice 6. Prisma Studio reads the new names

**Outcome.** Studio's Migrations view reads `prisma.ledger` and `prisma.contract`, and falls back to `prisma_contract` for a database not yet brought up to date. Its queries are in `data/migrations.ts` in prisma/studio. A pull request there. It is safe to release at any time, and must be released before the ORM release that renames the schema.

**Also.** Console (`prisma/pdp-control-plane`) reads the same tables through Studio's `readRecordedSchema` (`packages/interactors/src/database/getRecordedDatabaseSchema.ts`), so it needs the Studio release that contains this change before that ORM release ships. The upgrade instructions' line about updating Studio names the Studio version once it is published.

## Slice 7. Storing contracts becomes a feature every target can provide, with a setting

On PostgreSQL, the Prisma contract space has a table, `prisma.contract`, that keeps each contract a migration reaches, keyed by its hash. Every migration that `db migrate`, `db init` or `db update` applies writes its destination contract there, and nothing turns that off. Prisma Studio's Migrations view joins it to the ledger to show the schema before and after each migration, and the Console's recorded-schema page, its compare-with-main view and its MCP schema tool read it through Studio's `readRecordedSchema`. No CLI command reads it. A row is a whole contract, about 2–3.5 KB per model, and nothing deletes rows.

**Decided with the operator so far** (open to challenge on evidence):

- Storing contracts becomes a first-class feature: an interface the framework defines and any target can provide, with no case in the framework for PostgreSQL or Prisma Postgres. Studio and other tools read through it.
- A setting in `prisma.config.ts` controls it, not the database config: storing contracts is not a rule the database enforces on every tool, and a database may hold rows from before the setting changed either way, so readers handle a missing contract regardless.
- The setting is on by default, so today's behaviour is unchanged; a team whose contracts are too large turns it off.
- The setting controls only whether commands write contracts. The table, or collection, exists on every target that provides the feature, whatever the setting, as part of the Prisma contract space's contract.

**Built.** The spec is [slices/7-contract-store/spec.md](slices/7-contract-store/spec.md), with its architect and principal-engineer reviews beside it. Storing contracts is the family capability `ContractStoreCapable` (read only at the framework); a SQL target declares a contract store on its adapter descriptor, and the family stores each migration's contract before its ledger row. `db.ledgerContracts` reaches the control client and its published operations as `ledgerContracts`: unset stores where the target can, `false` stores none, and `true` refuses with `MIGRATION.CONTRACT_STORE_UNSUPPORTED` where the target cannot. `ControlClient.readContract` is what slice 10 reads through.

**Still to decide:** the interface's shape, and whether it replaces the published `destinationContractJson` argument the runner passes to `writeLedgerEntry` (if so, that part lands before `8.0.0`); what a target without the feature does with the setting on, given the default; the setting's name. The other targets are not generally available, so providing the feature on them can follow in any 8.x release.

## A step for the 8.0 rollout: squash the Prisma space's migrations

When Prisma 8 goes from release candidates to 8.0, the migrations of Prisma's own tables that the release candidates shipped are squashed into the fewest migrations possible, so 8.0 users are not given obsolete steps. The stream lead holds the rollout checklist this step belongs to.

The constraint: a release candidate's database records the hash of the last of these migrations it ran. After the squash, 8.0 must still recognise each such hash, and treat it as "run the first migration again", which works because every step of it skips what already holds. Otherwise 8.0 refuses that database. Design this when the step is due.

The squash also rewrites the checks of SQLite's and PostgreSQL's first migrations that find a project's own table or schema of one of Prisma's names. They are published, so they were left alone. Today they say to rename it by hand and change the contract, which is wrong for a table a model maps to: renaming it by hand leaves the contract signature at a table that no longer exists. Give them the wording MySQL's and MongoDB's first migrations have: the database is unchanged; rename by hand only what no model maps to; rename a mapped table through a migration with the release the project used before, as the upgrade instructions say. On PostgreSQL the guide renames a project's schema `prisma` by hand and asks the user first when the project applies migrations, so its wording follows that guide. The planners' reserved-name refusals are text in code, and already say this.

## A step for the 8.0 rollout: check and update Supabase's Prisma guide

Supabase's [Prisma guide](https://supabase.com/docs/guides/database/prisma) has users connect as a custom role named `prisma`, with privileges on the schema `public` only. Two things probably go wrong with Prisma 8, and neither has been checked on a real Supabase database. First, the role has no `CREATE` on the database, so the first command may fail to create the schema `prisma`. Second, Supabase gives roles the search path `"$user", public, extensions`, so once the schema `prisma` exists, a role named `prisma` resolves names without a schema there first: raw SQL or another tool that writes `CREATE TABLE foo` or reads `config` reaches Prisma's schema. A project that connects as `postgres`, Supabase's default, has neither problem. Before 8.0, follow the guide by hand against a Supabase project with Prisma 8, and get the guide changed so a user who follows it needs to change no role. This is on the stream lead's rollout checklist.

## Slice 8. Where an extension pack's extension is installed

GA plan stream 6 row 18, given to this project on 2026-11-29 because it touches the same migration and apply-order code. Today an extension pack declares its PostgreSQL extension in the `unbound` namespace and the planner installs it with `CREATE EXTENSION IF NOT EXISTS "<name>"` and no schema (ADR 321), so PostgreSQL puts it in whatever the connection's current schema is. The sketch: the pack keeps declaring its extension in `unbound`, as a requirement checked against the search path; a project that wants to place it also declares it in its own contract, in a named namespace, and then the project's migration installs it `WITH SCHEMA` that namespace while the pack's only checks it is reachable. A pack's migrations run before the application's, so either the pack's migration steps or the apply order has to change, and both are fixed once `8.0.0` ships. Start, once prisma/orm#31242 is ready for review, by checking the sketch against the planner and the apply order, then settle the design with the operator before building.


## Slice 9. Remove the contract signature fields no target uses

Once MongoDB keeps its records in Prisma's collections, no target writes or reads `contractJson`, `canonicalVersion`, `appTag` or `meta` of the framework's `ContractSignatureRecord`, and nothing but a CLI test helper uses `DATABASE_POLICIES_META_KEY`. These are published framework types, fixed at `8.0.0`: if they ship, extension authors see fields that mean nothing for all of Prisma 8, and removing them later is a breaking change. So they are removed before `8.0.0`.

- Remove the four fields from `ContractSignatureRecord` and the types built from it, and remove `DATABASE_POLICIES_META_KEY`.
- Stop MongoDB's adapter filling the fields with empty values.
- Change the CLI test helper `packages/1-framework/3-tooling/cli/test/helpers/database-config.ts`, which models policies kept on the application signature, to model them where every target keeps them: the database's configuration.
- Record the removals in `api-breaks.json` and in upgrade instructions for extension authors.

## Slice 10. Studio and the Console show a migration with no stored contract simply and consistently

Since slice 7, a database may have migrations whose contract is not stored, because the project turned storing off, or because a migration's snapshot could not be read. Studio's Migrations view and the Console then show advice that does not help, and Studio draws a migration with a missing contract as if every model were removed or added. The spec is [slices/10-studio-console/spec.md](slices/10-studio-console/spec.md).

**Built** in prisma/studio and prisma/pdp-control-plane, by two sessions. Studio and the Console keep reading the tables directly; `ControlClient.readContract` is for readers that use the ORM. In prisma/orm this slice changes only this plan and the documentation of `readContract`.

**Release steps,** in order:

1. The Studio pull request, then a Studio release.
2. The Console pull request, with its bump to that Studio release. Its message change alone does not need the release, so it may ship earlier as its own pull request.
3. A prisma-cli bump to that Studio release, and a prisma-cli release, for `prisma studio`.

Steps 1 to 3 go on the stream lead's rollout checklist, with the list of Studio's other unreleased changes that the release also carries. This slice's row becomes "Done" once the Studio and Console pull requests have merged.

## Slice 11. Fix the defects recorded during the project

The defects found during the project and recorded instead of fixed, listed under slice 5 and under "Recorded, not yet scheduled" below.

- **Advice after a failed first migration on a fresh database.** When a check of the Prisma contract space's migrations fails, the CLI names the upgrade instructions only when an earlier release of Prisma 8 set up its records in the database: the `_prisma` space has a signature row, or the read is refused because a release candidate's records are still in place. On any other database, including one whose own table or schema takes one of Prisma's names, it says to meet the requirement, or deal with the objects named, and run the command again, which sets them up.
- **The unreadable-snapshot warning.** `db init`, `db update` and `db migrate` report a migration whose contract snapshot cannot be read as the warning diagnostic `MIGRATION.SNAPSHOT_UNRECORDED`, which prisma/orm#31446 introduced on `main` and this slice keeps, printed with the ⚠ marker and code. Its `why` says Prisma Studio and the Console cannot show that migration's schema, and that restoring the snapshot repairs only the file. A failed run, whether its call returns the failure or throws, carries the warning on its error.
- **One reserved-name check.** The SQL family finds the names reserved for Prisma's tables and refuses them in the planner and the runner. Each target passes its names: PostgreSQL its schemas, SQLite and MySQL their tables. Messages are unchanged, except that SQLite's now says the names are reserved in any letter case, as MySQL's does, since both compare table names that way.
- **Being designed: a duplicate `_prisma` ledger row from two racing commands.** The cause, the options and the recommendation are in [slices/11-recorded-fixes/ledger-race.md](slices/11-recorded-fixes/ledger-race.md). Changing how a run decides what to apply is agreed with the operator before it is built.

## Recorded, not yet scheduled

- **Fixed in slice 11: the unreadable-snapshot warning lacked the ⚠ marker other warnings have.** The warning a run prints for a migration whose contract snapshot is malformed (`unrecordedSnapshotWarning` in the CLI, through `onUnrecordedSnapshot`) is printed without the ⚠ marker the CLI's other warnings carry, so it is lost among the progress lines; it also prints the path twice and does not say that Studio and the Console cannot show that migration's schema. Found by slice 7's manual QA.
