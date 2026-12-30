---
type: ADR
title: "Each target has a contract space for Prisma's own tables"
description: "Prisma's own tables in a user's database change by migrations that the installed package brings. Commands that change a database, such as `db migrate`, apply these first, even if the command is then refused. Commands that only read never do, and report outdated tables. Within a major version, such migrations only add. Hashes that were released never change, so every later release recognises them."
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/databases.md"
---

# ADR 339 — Each target has a contract space for Prisma's own tables

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-11-27
**Domain:** Migration System, Adapters & Targets
**Changes:** [ADR 212](ADR%20212%20-%20Contract%20spaces.md) (one space is read from the installed package), [ADR 021](ADR%20021%20-%20Contract%20Signature%20Storage.md) (the tables are created by a migration), [ADR 320](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md) (a refused command has still brought Prisma's own tables up to date; on PostgreSQL the policies are in `prisma.config`). Each is updated in place. On PostgreSQL the contract signature is split into `prisma.signatures` and `prisma.config` ([ADR 021](ADR%20021%20-%20Contract%20Signature%20Storage.md)).

## At a glance

Prisma keeps tables for itself in a user's database: the record of which contract each contract space was signed with, the ledger of migrations applied, and on PostgreSQL a store of contracts by hash, whose storing the project can turn off ([ADR 344](ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md)). A user upgrades Prisma and deploys as usual:

```bash
pnpm add @prisma/orm-postgres@latest
prisma db migrate
```

Before `db migrate` reads anything, it brings Prisma's own tables to the form the installed release expects. On a database created by a release candidate that means renaming the schema `prisma_contract` to `prisma`. On a new database it means creating the tables. On a database already up to date it means reading one row. The user writes nothing and is asked nothing, and these tables are not listed among the user's own migrations. When the step changed something, the command says so in one line. It does not list what it did: the runner's result does not say which operations ran, and adding that to a framework type was not worth it for a line that appears once per database. The upgrade instructions say that the first such command renames the schema.

The tables are a contract space, named `_prisma`, that the target package carries: a contract and migrations in the same form an application's or an extension's have. This record calls it the Prisma contract space.

## Context

Until this decision each target's runner created these tables itself, with `CREATE … IF NOT EXISTS` statements its adapter supplied, before it read a contract signature. `db sign` created the signature table by a second route. A table that existed was never changed, so a database kept the form of whichever release first touched it, and a later release that expected a new column failed with a database error. The project kept no code for older forms.

From `8.0.0` the compatibility policy promises that no upgrade within Prisma 8 fails because of these tables. So they need what the user's own tables have: a recorded form, and a way to move from one form to the next.

## Decision

### The tables are a contract space the target package carries

An extension such as pgvector holds a contract and migration folders in its package and carries them on its descriptor in a `contractSpace` field ([ADR 212](ADR%20212%20-%20Contract%20spaces.md)). A target package does the same for Prisma's own tables, with the same `contractSpace` field on the target's control descriptor. The contract is emitted and the migrations are written with the same commands and in the same file formats. One thing differs in the layout: the config used to emit them sits in the target's adapter package, because a config names an adapter and the adapter depends on the target.

The space's name is `_prisma` on every target. The framework holds that name as a constant, with one function that answers "is this the Prisma contract space", and everything that treats the space differently asks that function. No extension or application can declare a space of that name: the code that builds the list of spaces refuses any name that is not a valid folder name, which begins with a letter. That check is what refuses it today; nothing about the space depends on it, since the space never comes from the user's repository. A user's contract may not place a PostgreSQL namespace in the schema `prisma` or `prisma_contract`, since Prisma's tables are there; planning and applying such a contract are refused ([ADR 338](ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md)).

Each target has its own contract and migrations, in its own database's terms. The framework has no say in what a target stores or what it calls it, because the target also writes the queries against it.

The space's own row in the contract signature table (`prisma.signatures` on PostgreSQL) records the hash of its contract, which says which form the tables are in, and the invariants its migrations provided. No version number is needed. Its migrations leave ledger rows like any other space's.

### It is applied in a first phase, from the installed package

The commands that change a database (`db init`, `db update`, `db migrate`, `db sign`) begin by bringing this space up to date:

1. Read the Prisma contract space's own row. A missing table reads as "no row".
2. If the row is at the newest contract in the installed target package, stop.
3. Otherwise find the path through the migrations on the target descriptor and apply it with the target's ordinary runner, in its own transaction where the target has one. The runner writes the space's row and ledger rows as for any space.

Only then does the command read the other spaces' rows and the database's policies, and plan.

Three things differ from an extension's space:

- **It is read from the installed package, not from the user's repository.** An extension's contract and migrations are copied into the user's repository, and only those copies are read when migrations are applied. These tables must match the release that is installed. A user who upgraded Prisma and deployed without emitting would otherwise apply an old copy, and the new release would then write to tables in the old form. The target package is always installed when migrations are applied, because the runner is in it.
- **It is applied before anything is read.** Every command reads the rows of all spaces and the policies before the runner starts, and plans from what it read. A migration of these tables that ran inside the same runner call would move the rows after the plans were made.
- **It is not part of the list of spaces built from the repository.** So no command lists it and no folder under `migrations/` is written for it. The checks for rows of undeclared spaces count it as declared. `migration log` does not show its ledger rows; a user can read them in the table.

The phase is run by the control client, the programmatic interface the commands are built on, so a program that uses the client gets it too. Code that reaches the runner or the sign path without the client does not, so a program that does that calls `bringPrismaContractSpaceUpToDate` on the client first. On PostgreSQL such a caller is refused before anything runs when the tables do not exist in `prisma`, with `MIGRATION.PRISMA_TABLES_MISSING`, and when the space is still at its earlier contract, the release candidates', with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`. Every runner reads the space's signature before it looks for missing tables, and that read reports the earlier contract, so `MIGRATION.PRISMA_TABLES_MISSING` means only that the space was never applied to the database. A caller whose tables exist but are at an older contract of the space is not refused; it runs against tables that lack only what later releases added. The client's lists, `readAllSignatures()` and `readLedger()` with no space, leave out the Prisma contract space's rows, so a program that reads them sees every other space the database records but never Prisma's own; the commands read those rows from the family instance, below the client.

The control client also applies the project's `db.ledgerContracts` setting, for the same reason ([ADR 344](ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md)). With `true`, on a target that cannot store contracts, `dbInit`, `dbUpdate`, `migrate` and `bringPrismaContractSpaceUpToDate` refuse with `MIGRATION.CONTRACT_STORE_UNSUPPORTED` before the phase runs, so that refusal comes before any change, unlike the refusals described next. The phase itself never stores a contract, whatever the setting: the contracts of its migrations belong to the release, not to the project. PostgreSQL's `prisma.contract` is part of the space whatever the setting.

### The phase commits before the command's own checks

The phase is its own transaction and commits before the command reads the policies, loads the user's migrations, or asks the user anything. It has to: on a release-candidate database the policies are in the tables the phase renames.

So a command that is then refused, cancelled, or fails for any other reason (a migration folder it cannot read, for example) has still brought Prisma's own tables up to date. `db update` on a database whose change policy forbids it renames the schema and then refuses. This is the one thing a refused command changes, and [ADR 320](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md) says so. The policies govern how the user's schema may change; the phase touches only Prisma's own tables, only adds within a major, and leaves the database in the form the installed release needs whatever the command then does.

If the user's migration fails after the phase, Prisma's own tables stay up to date.

### Commands that only read

`db verify`, `migration status`, `migration log`, `db migrate --dry-run`, a dry run, and the SQL client's check on first use do not run the phase. Pointed at a PostgreSQL database that still has `prisma_contract`, each reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` and names the commands that bring the records up to date (`prisma db migrate`, `db update` or `db sign`, whichever the project uses); the client logs it as a warning, when it is given a log, and runs the query. `db verify` also reports it when the tables are in the current schema but at an older contract of the space than the installed release carries. One code covers both, because the user does the same thing in both. Under `db.ledgerContracts: true`, on a target that cannot store contracts, `db migrate --dry-run` and the dry runs of `db init` and `db update` refuse with `MIGRATION.CONTRACT_STORE_UNSUPPORTED` before they read the database.

### Within a major version its migrations only add

Application instances on an earlier release keep reading these tables while a deploy is in progress, and a team may roll a release back. So within a major, a migration of this space after the first adds columns, tables or rows and changes nothing that exists. A test in the target package checks it. A change that is not an addition goes into the next major's migrations and is applied the same way.

One thing must stay fixed for longer than a major: where a release finds the space's own row. Every release reads it from the contract signature table, through its columns, before it knows which form the tables are in. A later major that moved that table or removed one of those columns would make every earlier release see no row and plan from an empty database. So the signature table and the columns a release reads keep their place and form in every later major. On PostgreSQL that is `prisma.signatures` with `space`, `core_hash`, `profile_hash` and `invariants`, fixed from `8.0.0`. The release candidates' single `marker` table, which also held the policies, was split into `signatures` and `config` before `8.0.0` for that reason: after it, the split could never have been made.

The migrating role must own Prisma's tables, since a later migration that adds a column needs ownership of the table; it needs only `USAGE` and `CREATE` on the schema itself. Renaming a release candidate's schema is the exception: it needs ownership of `prisma_contract`. The first migration checks that before it renames, and a later migration that alters a table checks it in its own precheck, so the role gets a message with the statement that fixes it rather than a database error.

On PostgreSQL, SQLite and MongoDB the runner writes the signature and the ledger between two migrations of this space, too, so it may write a column or field that a later migration of the space adds only once that migration has run.

### Its released hashes never change

A database records the hash of each migration of this space it ran and of the contract each one reached. A later release finds the database's form only through those hashes. So once a release has shipped a migration of this space, its hash and the hash of the contract it reaches stay as they are for every later release. A change to the emitter or to the hashing rules that would change them must keep the released ones.

The same holds for the release candidates' migrations of this space. `8.0.0` ships fewer migrations in their place, but it, and every later release, still recognises every contract a release candidate's database may have recorded: a release recognises a contract when one of the migrations it ships starts from it or reaches it. A test in each target package lists those contracts and fails when one no longer leads to the current one.

On every target the first migration reaches the current contract, so a new database runs one migration. PostgreSQL, MySQL and MongoDB ship no other. SQLite ships a second one, `20261214T1419_rename_unbound_namespace`, as `8.0.0-rc.29` released it. It has no operations, and only a database that `8.0.0-rc.26`, `rc.27` or `rc.28` set up or brought up to date runs it: those releases recorded a contract that differs from the current one only in the name of a namespace, and this migration starts from that contract. Without it, `8.0.0` would refuse such a database with `MIGRATION.INSTALLED_SPACE_UNREACHABLE`. A list of replaced contracts on the contract space, each of which makes the database run the first migration again, would allow a single migration, but it would add a concept to the framework for one empty migration.

The first migrations of PostgreSQL and SQLite have other hashes in `8.0.0` than in the release candidates, because the text of one of their checks changed. No command compares the hash in a ledger row of this space with the installed migration's, so a database that ran the earlier form needs nothing. The command-line tools of `8.0.0-rc.26` to `rc.28` refuse a SQLite database that `8.0.0` set up, with `MIGRATION.INSTALLED_SPACE_UNREACHABLE` and without changing it, because its ledger never names the contract they know.

### A database that is ahead of the installed release

An earlier release that meets a database a later release has brought further finds a row at a hash it does not know. It decides from two things the database records:

- **The space's ledger.** When the installed release's newest contract appears there as a destination, the database has passed through this release's form.
- **The row's invariants.** A migration of this space provides an invariant exactly when an earlier release must not use the tables afterwards. So a migration within a major provides none, and the first migration of a major that changes the tables incompatibly provides one.

The release carries on, applying nothing, when its newest contract is in the ledger and the row records no invariant the installed package does not know. Otherwise it stops with `MIGRATION.INSTALLED_SPACE_UNREACHABLE`: either the tables were changed by a later major version, and the user must use that release, or the row is one nothing explains.

`db verify` applies the same rule through the same function, so it reports what a command that changes the database would do.

### `8.0.0` writes the space's row, and release-candidate databases are brought up to date

Every database from `8.0.0` on says which form its tables are in. A database set up by a release candidate has the tables and no row for this space, so the phase runs the first migration. Each step checks whether its result already holds and is skipped if so; then the row is written.

On PostgreSQL the first migration:

1. Checks that the schema `prisma`, if it exists, is Prisma's: it passes when `prisma.signatures` is there with the columns every release reads, and otherwise when the schema holds only what this migration creates, or nothing. Anything else stops the command and is named. A release candidate's `prisma_contract` must likewise hold only Prisma's tables.
2. Checks the release candidate's tables, where they exist, for the expected columns. A database from before the release candidates can have these tables in an older form; the command then stops and names the table. Those forms are not migrated.
3. Renames the schema `prisma_contract` to `prisma` ([ADR 338](ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md)). `ALTER SCHEMA … RENAME` changes only the catalogue, so it is instant at any size.
4. Creates the schema and each table that is missing: `signatures`, `config`, `ledger` and `contract`.
5. Moves the release candidate's `marker` rows into `signatures`, moves the application row's policies into `config`, and drops `marker`. The three happen together or not at all, and are skipped once `marker` is gone.
6. Checks the result.

More cases stop it without changing anything, each checked on its own with a message that gives the statement that fixes it: the role does not have the privileges of the owner of `prisma_contract` or of one of its tables; the role may not create schemas in the database, which PostgreSQL requires for a rename; `prisma` already exists beside `prisma_contract` and holds anything, so it is not clear which schema to keep; `prisma` exists and is empty but owned by another role. An empty `prisma` the role owns is dropped, and the rename goes ahead.

A user's own `prisma.signatures` that lacks the columns Prisma reads is treated as no row, so the first migration's checks run and stop the command with a message that names the table. A command that only reads gets the database's own error in that case.

The text of a failed check is part of the migration's hash, so it cannot change once released. The checks that stop on a project's own table, collection or schema name the address of the upgrade instructions, so that address must keep working for all of Prisma 8. The command-line error around the check adds more advice. After a failed check, the client reads the database's contract signatures, and the result decides the advice:

- The `_prisma` space has a signature row: an earlier release of Prisma 8 set up its records, so the error gives the address of the upgrade instructions.
- The read is refused with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, because the records are still where a release candidate kept them: the same.
- Anything else: the client cannot establish that an earlier release set up these records, so it gives the advice for setting them up for the first time, and the error says to meet the check and run the command again. This covers a read that fails because a project's own table or schema takes one of Prisma's names, and a read that fails for another reason, such as a dropped connection.

A consequence: a release candidate's command-line tool or application, pointed at a database that `8.0.0` has brought up to date, finds no contract signature. The application warns and runs ([ADR 333](ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md)). A release candidate's command-line tool must not be used against such a database. It does not see the records, creates a new, empty `prisma_contract`, which later releases ignore, and applies every migration again from the beginning: steps whose result already holds are skipped, but a data migration or raw SQL without such a check runs again. So every service and pipeline that changes a database moves to `8.0.0` together. Nothing in a later release can stop an earlier one doing this; the upgrade instructions say it first.

### Two commands at once

The runner takes its lock before it applies anything, and the phase read the space's row before that. Two commands that start together both plan the same migration. The second waits for the lock.

- On the first migration, the second then finds `prisma.signatures` in place, so the schema counts as Prisma's; every step's result already holds and is skipped, and it writes a second ledger row for the Prisma contract space. The tables and the user's data are correct.
- On a later migration, the runner refuses the second because the row moved under it. The phase reads the row again, finds it up to date, and carries on.

The second row on the first migration is left as it is. The cause is that a plan from the empty contract has no starting signature, and every runner but MongoDB's skips its check of the starting signature in that case. Preventing it on the others would mean passing the runner the signature the caller read, `null` included, and checking it under the lock, a change to the runner interface. For the Prisma contract space a second ledger row for the same migration, whose operations were all skipped, changes no table and no data; the only visible effect is that the space's history lists its first migration twice.

The same gap exists for the application's first migration when two `db migrate` commands both plan it before either has written the application's signature; on MongoDB only when the second also starts before that. There it can matter: the second run executes every operation again, each operation whose postcheck already holds is skipped, but a data transform without a check runs a second time, which can insert duplicate rows or fail on a constraint.

## Where this stands

Every target follows this record: PostgreSQL, SQLite, MySQL and MariaDB with tables, MongoDB with collections of the same names.

### MySQL and MariaDB

MariaDB's descriptor is built from MySQL's, so both carry the same space and the same first migration. A MariaDB database therefore applies MySQL's Prisma contract space: its contract's target is `mysql`, and its ledger rows record operations whose target is `mysql`, beside the project's own, which name `mariadb`. This works because Prisma's tables and the statements that create and move them are the same on both servers. The first migration never asks which server it runs on: where the servers differ, it takes the stricter rule on both, such as refusing another table's check constraint named `prisma_config_single_row`, which only MySQL requires, or accepts what either reports, such as a `json` column that MariaDB reports as `longtext`. It also relies on the framework comparing the target of a project's contract spaces with the stack's, and not that of the space a target installs. A later check that compared an installed space's target with the stack's would have to allow this, or it would refuse every MariaDB database; and if MariaDB ever needs a Prisma contract space of its own, that space's first migration has to start from the MySQL space's contract, which MariaDB databases already record. Two things differ from PostgreSQL and SQLite:

- **MySQL commits each DDL statement as it runs**, so the first migration cannot happen together or not at all:
  - **A rerun finishes it.** A table is created only when absent, the signatures and the policies are copied with `ON DUPLICATE KEY UPDATE`, so each replaces the copy an earlier run made, which a release candidate's tool may have moved on since, and a ledger row counts as copied when `prisma_ledger` holds the same entry (space, migration, contracts and time), whatever its id. A ledger row keeps its id while every row of `prisma_ledger` is the copy of a row with the same id; otherwise, as after a release candidate's tool created `_prisma_ledger` again and its ids started over, the rows not yet copied get new ids above every other, in order. Each old table is dropped only after its rows are copied.
  - **The marker goes last, then the row.** The ledger is moved before the marker, so the statement that drops `_prisma_marker`, the last of the release candidates' tables, runs last. The runner writes the Prisma contract space's row after that, so the migration has finished exactly when that row exists. The copy never takes a `_prisma` row from `_prisma_marker`, so only the runner writes it.
  - **Reads while it is unfinished.** The release candidates never wrote a signature for the `_prisma` space, so its earlier contract is recognised by where its records are: while either of those tables is there and the row is not, the space is at that earlier contract. From then on it is handled like any contract space behind its head: every read outside the Prisma contract space reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, whether the migration has not run or stopped part way, and the runner refuses a space other than the Prisma contract space with the same code, from its read of that space's signature, which comes before its check for missing tables. Only reads of the Prisma contract space's own row and ledger go on, so the next command finishes the migration. A run that stops after dropping `_prisma_marker` and before writing the row leaves every record copied: reads read them, and the next command writes the row. A role that may not read `prisma_signatures` gets `CONTRACT.SIGNATURE_READ_FAILED`, as for any space whose signature it may not read, even when it can read a release candidate's table.
  - **Tables an older tool creates again.** Once the row exists, a release candidate's tables are ignored. A release candidate's migration commands create both again whenever they run, and its `db sign` creates `_prisma_marker` and writes a signature there. Such tables may then hold records, written by the older tool, that this release does not read: the database's records are the ones in Prisma's tables.
  - **No table vouches for another.** Only `prisma_signatures` is taken as Prisma's by the columns every release reads; `prisma_config` and `prisma_ledger` must have only Prisma's columns, since a run that stopped once it created `prisma_signatures` would otherwise take a project's own table of those names as Prisma's. This binds later releases: the runner writes the Prisma contract space's row once, after the last migration of the space it applies, so if a later migration of this space adds a column to `prisma_config` or `prisma_ledger` and a run stops after that column is added and before the row is written, the next command runs the first migration again and refuses Prisma's own table. Before a later release adds such a column, the MySQL runner must write the Prisma contract space's row after each migration of that space, so a rerun starts from the migration that stopped. A test of the MySQL target's space fails while any migration after the first names either table.
  - **Locking.** The runner applies the Prisma contract space under its lock, as any space.
- **The MySQL runner checks the schema of every space it applies**, not only the application's, because on MySQL a space's signature is written when that space ends and is the point at which it counts as applied. It skips that check for the Prisma contract space alone: introspection hides Prisma's tables from every contract, so the space's own contract could never match, and its first migration checks the tables' columns itself.

### MongoDB

MongoDB keeps the three records as collections, `prisma_signatures`, `prisma_config` and `prisma_ledger`, beside the application's ([ADR 190](ADR%20190%20-%20CAS-based%20concurrency%20and%20migration%20state%20storage%20for%20MongoDB.md)). Its Prisma contract space's contract is PSL, like the SQL targets', and each collection has the `$jsonSchema` validator its model derives, MongoDB's form of a column's type. The release candidates kept every record in one collection, `_prisma_migrations`, at the space's earlier contract; the first migration copies its documents and drops it. What differs from the SQL targets:

- **No transaction, no lock.** MongoDB commits each command as it runs and has no lock, so the first migration is finished as MySQL's is: each step is skipped when its result holds, each copy is a `$merge` on `_id` (the ledger's keeps an entry an earlier run copied, and the signatures' and policies' replace a document of the same `_id` with the release candidate's, which writes an earlier run's copy again as it was), and `_prisma_migrations` is dropped after every copy and before the runner writes the Prisma contract space's signature. The release candidates never wrote a signature for the `_prisma` space, so its earlier contract is recognised by where its records are: while `_prisma_migrations` is there and that signature is not, the space is at that earlier contract, whether its migration has not run or stopped part way. Every read outside the Prisma contract space then reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, and so does the runner, asked to apply another space, before it looks for missing collections. A `_prisma_migrations` a release candidate's tool creates again after the migration is ignored.
- **Collections appear on their first write.** A signature written before the first migration ran would create `prisma_signatures` without its validator, which that migration would then refuse as a project's own. So the runner refuses a space other than the Prisma contract space, and `db sign` refuses to sign, with `MIGRATION.PRISMA_TABLES_MISSING` until the three collections exist, on a database the space was never applied to; on one still at the space's earlier contract, the runner's read of the signature reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` first.
- **Validators, not columns.** The first migration takes `prisma_signatures` as Prisma's when its validator declares `_id`, `storageHash` and `profileHash` as strings and `invariants` as an array, the fields every release reads the Prisma contract space's signature through; `prisma_config` and `prisma_ledger` only when their validator is the one it creates. A view of one of these names, a document in `_prisma_migrations` that no release candidate wrote, and a view that reads from `_prisma_migrations` also stop it before anything changes. Within Prisma 8, a later migration of the space may add indexes, and add optional properties to a validator, since an earlier release still writes documents without them. It may also add a collection that has the mark described below. It changes nothing else, and a test of the space fails on anything else. MongoDB's planner classes a validator change as widening, so the test judges a migration by what it changes in the space's contract and by the commands it runs, not by its operations' classes. The same consequence follows as on MySQL: before a later migration changes `prisma_config` or `prisma_ledger`, the runner must write the Prisma contract space's signature after each migration of that space, and a test of the space fails while any migration after the first names either collection.
- **The mark of a collection that a later release adds.** An earlier release must leave such a collection alone, and not take it for one that the project no longer needs. It knows it by two things: the name begins with `prisma_` and not with `prisma_swap_` ([ADR 338](ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md)), and its validator has a property `_prisma` at the top level of its `$jsonSchema`, optional and in no document: `{ $jsonSchema: { bsonType: 'object', required: ['_id'], properties: { _id: { bsonType: 'string' }, _prisma: { bsonType: ['null', 'bool'] } } } }`. So one model has such a collection to itself: for several models, the derived schema has only `anyOf` there. MongoDB creates a collection together with its validator, so it is never there without the mark. Every later release keeps to this mark, and a later change of the validator keeps it, too. The three collections of today have no mark, because every release knows them by their names. Any other collection of such a name that a database has is the project's own, and every command reads and changes it like the project's other collections, although a contract may not declare it. A project may have used the name before it was reserved, so the migration that adds a collection has to check what it finds. The project's older migrations may still create and rename a collection of that name, so the runner refuses an operation of another contract space on a marked one, on the three collections of today, and on `_prisma_migrations`. `8.0.1-ea.0` does not know the mark, and its `db update` plans to drop such a collection.
- **The schema check.** The runner checks the schema of every space it applies but the Prisma contract space, whose collections introspection hides; the first migration checks them itself.
- **Two commands at once.** Both run the first migration. Each either finishes it or fails with `MIGRATION.CONCURRENT_CHANGE`, for a document or collection the other created first, a collection the other dropped while it read it, or the Prisma contract space's signature the other wrote first; both can fail. Run again, the command finishes what is left. The phase retries only on `MIGRATION.SIGNATURE_ORIGIN_MISMATCH`, which the targets that lock return, and MongoDB when the other command finished before this one's first operation.
- **A failed attempt.** An error thrown while the first migration runs says to run the command again. The signatures and the policies are copied again when their copy no longer matches its source, so a release candidate's tool that ran between two attempts loses nothing; ledger entries, which never change, are copied once.

## Consequences

- Prisma's own tables can change in any release, by an ordinary migration, with no step for the user.
- A target author ships a contract and migrations for these tables, as an extension author does for theirs.
- On PostgreSQL the tables are described in four places: the contract, the statements that create them, the columns the first migration checks, and the table definitions the adapter reads and writes through. Tests keep them in agreement. With an emitted contract a target can query its own tables through a client typed from it, which would remove the last of these; that is not done yet.
- This is a stated exception to [ADR 212](ADR%20212%20-%20Contract%20spaces.md), which says everything needed to apply and verify a database is in the user's repository. For this one space it is in the installed target package.
- A refused, cancelled or failed command is no longer guaranteed to change nothing: it may have brought Prisma's own tables up to date.
- `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` is raised by the commands that read the database without changing it (`db verify`, `migration status`, `migration log`, `db migrate --dry-run` and dry runs), and is also a finding of `db verify`, where findings exit with code 4 as the other drift findings do. Wherever it is raised as an error its payload is the same, the space's id and nothing else; its `why` says what was found, for a reader, not for code to match on. The SQL client's warning carries the code and the same advice, without the payload.

## Alternatives considered

- **A version number on the contract signature and ledger,** which the runner reads, for example from the signature's `meta` column, to add missing columns with `ALTER TABLE` before it applies a migration. Rejected: a contract hash already says which form the tables are in, and a second mechanism for the same job is not needed.
- **The contract itself in a column of the signature row,** `contract_json`, with its `canonical_version`. No release wrote either column. PostgreSQL keeps contracts by hash in `prisma.contract` instead ([ADR 344](ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md)).
- **Copying the space into the user's repository like an extension's.** Rejected: the tables must match the installed release, not the repository.
- **Adding the space to the list of spaces a command applies, first in the order, in the same transaction.** This is what the design first said. Rejected: the commands read every space's row and the policies before the runner starts, so on a database whose schema is renamed during the run they would plan from an empty database. Holding one transaction across reading, planning and applying would need the caller to own the runner's transaction, and `db update` asks the user questions between planning and applying.
- **Keeping the space in the list and making every reader look under the earlier names too.** It would keep one transaction and a refused command would change nothing. Rejected: the phase would still be needed for every later change to these tables, since a reader can fall back to an old name but not to a missing column; and every read of these tables, in every release of Prisma 8, would carry the release candidates' form.
- **Each target's runner adding its own space,** with nothing in the framework. Rejected: the mechanism would be written once per target and would drift.
- **A numbered list of statements kept by the target and run in order,** outside the migration system. Rejected: it is a second, weaker migration system beside the one that exists.
- **Telling a later major's database from a later minor's by a version number in the row.** Rejected for the invariant rule above, which uses what the row already records.
- **On MongoDB, no new collection within a major version.** Rejected: only the exact names protected a collection from an earlier release, and Prisma could not keep a new kind of record until the next major version.
- **Leaving alone every collection whose name begins with `prisma_`,** without a mark. Rejected: a project's own collection of such a name would be left out, too, so documents could stay behind in it without a word.
- **Leaving such collections alone only when the space's signature names a contract that the release doesn't know.** Rejected: the signature can be missing, and between the creation of a collection and the signature an earlier release would drop it.
