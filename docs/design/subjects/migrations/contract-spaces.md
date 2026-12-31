---
type: Subject Page
title: "Contract spaces"
description: "How an application, its extensions and Prisma ORM keep their tables in one database without getting in each other's way: how an extension's migrations get into the repository, who changes which table and in which order, and what becomes of the tables when an extension is removed. For example: a deploy doesn't need the package of an extension. What else an extension can add belongs to \"Extensions\"."
x-belongs-to: /design/subjects/migrations.md
---

# Contract spaces

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

A *contract space* is a contract with its migrations and its signature, and every table that a contract lists belongs to exactly one. So an application and its extensions can share a database, and a change to one contract space leaves the tables of the others alone.

## A contract space is the contract, the migrations and the signature of your application, of an extension or of Prisma ORM

Your application has a contract space, and so have Prisma ORM and each extension that creates tables, types or functions of its own. The database holds the signatures of all contract spaces side by side. The contracts and migrations of the application and its extensions are in the repository. An extension that needs nothing of its own in the database has no contract space. Nor has one that only uses an extension of PostgreSQL, such as pgvector, because your application's contract lists that.

An extension's contract space comes into your repository with `prisma contract emit`. If you add an extension that records who has changed what, here called `audit`, you find new files there:

```text
migrations/
  app/                                    your migrations
  audit/                                  the migrations of the extension
    20260301T0900_create_audit_event/
    refs/head.json
  snapshots/                              the contracts of both
```

Commit the new files, and don't edit them. The folder `audit` and the extension's contract in `snapshots` are copies of what the extension brings.

The next `db update` or `db migrate` first runs the extension's migrations, which create its table `audit_event`, and then changes the tables of your application. You never plan anything for `audit_event`, because it belongs to the extension.

The application of [Migrations](../migrations.md) uses `audit` for the countries of its users. When a country is changed, it stores a `CountryChange`, which refers to an event of the extension by a foreign key:

```prisma
model CountryChange {
  id      Int              @id
  userId  Int
  eventId Int
  event   audit:AuditEvent @relation(fields: [eventId], references: [id])
}
```

## The repository has a copy of each extension's contract and migrations

A deploy runs an extension's migrations from the copies in the repository, and never looks into the package. The checks before and after it work from the copies, too. So a deploy works in a pipeline or on a server where the extension isn't even installed. And the pull request shows the team what the extension will do to the database, before it does it ([ADR 212](../../../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)).

`contract emit` and `migration plan` write the copies from the installed package. They also write `refs/head.json`, which names the newest contract of the extension and the data invariants that this requires. The application needs no such file, because its newest contract is `contract.json`. Nobody edits the copies by hand, because the original is with the author of the extension. The migration hash would show it, and `migration ref invariant` and `migration ref policy` refuse to change the ref `head`.

Run `contract emit` with every update of an extension, because a copy is only as new as the last `contract emit` or `migration plan`. If you install a new version of `audit` and deploy without running one of them, the new package meets the old tables. The deploy can't notice this, because it knows only the copies. If you want to hold an update back, keep the old version of the package installed.

## No table belongs to two contract spaces

Every table, every column and whatever else a contract lists belongs to exactly one contract space. `audit_event` belongs to the extension, and `CountryChange` to the application.

`db update` leaves a table alone if a contract space other than the application's owns it. When you remove a model from your application, `db update` plans to drop its table. It recognizes such a table by two facts: the database has it, and the contract doesn't. For `audit_event`, both are true as well. So `db update` also looks up the owner of such a table. It can't simply hide the table from the comparison, because the foreign key of `CountryChange` leads there.

An extension brings a contract, and not just a script that creates its tables, because only a contract can say what belongs to it. What Prisma ORM can't read, it can neither check nor change. With a contract, the extension's tables are listed, reviewed, migrated and verified in the same way as those of the application, and they have a signature of their own.

Functions, operators and casts stand only in an extension's migrations, because a contract can't list them. So `db verify` doesn't compare them. `audit` brings such a function, `record_event`, which writes a row into its table.

Each contract space has its own contract and its own migrations, and they come together only in the database. So `audit` can get a new version while the application stays as it is.

If two contracts claim the same table, `migration check` reports it, and the commands that change or verify a database refuse. This can happen if both use a common name. One of them has to change its contract. If it is yours, give your table another name.

## While an extension is in the project, only its own migrations change its tables

`db init` and `db update` run an extension's migrations as well, although they change the application's tables without any. For the application, they compare the database with the contract. For an extension, that wouldn't be enough: the contract of `audit` doesn't contain `record_event`, so a comparison would never create it.

`db migrate`, `db init` and `db update` bring an extension to the newest contract of which the repository has a copy. Its author writes the migrations for this, and knows how the tables may change.

An update of an extension reaches production without anybody on the team planning a migration. Suppose that a new version of `audit` adds a column to `audit_event`. A developer installs it and runs `contract emit`. The pull request contains the new migration and the changed `head.json`, and the next deploy runs the migration in production.

Whoever plans a migration, or names a contract or a ref after `--to`, always means the application's. `db migrate --to staging` can't bring `audit` to an older contract. An extension always goes to its own newest one.

Some extensions list tables in their contract that Prisma ORM never changes, because a service manages them. The extension for [Supabase](../extensions/supabase.md) is one. It brings no migrations, and the commands only record its newest contract in the database.

## Every run carries out the migrations of extensions before it changes the application's tables

Every run goes through the extensions in alphabetical order, and through the application last, because an application may build on an extension, and an extension never on the application. The foreign key of `CountryChange` can only be created when `audit_event` exists, and a column can only have a type of an extension when the extension has created it.

## `db init` and `db update` refuse to run an extension's migration that fills in or converts data

If an extension's migration that still has to run contains a data change, that is, a query that fills in or converts values, only `db migrate` runs it. `db init` and `db update` refuse. The two commands keep their own limits, also for migrations that somebody else has written: `db update` runs no data changes, and `db init` runs only operations that add something to the schema. An operation that deletes data is another matter: `db update` asks for consent, and refuses if [the database forbids the loss](policies.md).

A new development database can need `db migrate` instead of `db init`. Suppose that a migration of `audit` adds a column and also fills it in for the old events. A colleague sets up a new development database with `db init`, and it refuses, because filling in a column adds nothing to the schema. `db migrate` builds the database, if the application's migrations lead to its present contract. It runs all migrations from the beginning, those of `audit` and those of the application.

`db migrate` can refuse the database, too. If no migration starts or ends at the contract with which `db update` has signed it, [plan the missing migration](changing-a-database.md#if-the-contract-in-a-databases-signature-is-in-none-of-your-migrations-the-database-needs-no-reset) first. If the database permits only `reconcile`, that is, changes without a migration, it refuses `db migrate`. Report this to whoever is responsible for the database.

[The policies](policies.md) of a database apply to all contract spaces in it. But `db init` and `db update` run an extension's migrations even in a database that permits only `reconcile`, because a comparison couldn't take their place.

`db init` and `db update` also refuse if the application's own contract space has a ref `head` that requires a data invariant, because a comparison can't provide it. Normally, there is no such ref.

## After an extension is removed, `db update` plans to drop its tables

`db update` treats the tables of a removed extension like any others that no contract lists: it plans to drop them, with all their data. When the team takes `audit` out of its config, `audit_event` has no owner any more. `db update` asks before it drops the table, unless the database permits this without a question or forbids it. Tables in a PostgreSQL schema that neither the application's present contract nor the one in its signature lists are left alone.

The removal alone deletes nothing in the database. `contract emit` removes the folder `migrations/audit/`, which it has written itself, and never a folder of yours. The table and the function stay. `db migrate` leaves them, too, and `db verify --strict` reports the tables. Prisma ORM doesn't undo the extension's migrations, because it has only the contract to go by, and would miss what they created beside it.

Decide about the data before you remove an extension. `CountryChange` refers to a model of the extension, and this reference has to change before the extension can go.

- **To keep the events,** make the application the owner of the table. Declare `audit_event` in the application's contract, in the form that the table has, together with the removal of the extension and before the next `db update`. In a database that has the table, a run skips creating it.
- **To be rid of them,** drop the table with a migration of the application. `migration plan` doesn't write this operation, because it compares two contracts, and the table is in neither. The author adds it by hand.

Keep the snapshots of a removed extension. If they are gone, the commands no longer remove its signature from the database, `db init` and `db update` refuse, and `db verify` fails. As long as `migrations/snapshots/` has the contract that the signature names, the next command that writes signatures removes it, and until then `db verify` passes. This contract shows that the project once had the extension. Without it, the signature could belong to another version of the project that uses the same database.

## If a command refuses because an extension lacks a migration, install another version of the extension

You can restore a folder or a contract that is missing in your repository yourself, but only the author of an extension can supply a migration that it lacks. A command can refuse for these causes:

| Cause | What to do |
| --- | --- |
| No migration leads from the contract in the extension's signature to the newest one, or none on the way provides a required data invariant | Install a version of the extension whose migrations do. You can't plan this yourself |
| The contract of the extension lists a table that Prisma ORM has to create, and brings no migration for it | Install a version that brings one |
| A folder in `migrations/` belongs to no extension, or an extension with a contract space has no folder | Run `contract emit` and commit the result. It removes only what it has written itself, so move any other folder out of `migrations/` |
| The database has the signature of an extension that the project doesn't have, and `migrations/snapshots/` has no copy of its contract | If the project once had the extension, restore its contract in `migrations/snapshots/` from version control. If another version of the project uses the database, run the command from that version, or use a database of your own. If neither is so, the error says where the signature is stored, so that you can delete it |

`db init` and `db update` refuse a database with an unknown signature of an extension, as in the last row, and `db verify` fails. `db migrate` and `db sign` leave the signature alone and do their work. Delete it only if no version of the project that uses the extension still runs on this database.

## Prisma ORM's own tables, such as the one with the signatures, are updated first

Prisma ORM stores the signatures, the policies and the ledger in tables of its own, and every command that changes a database brings these up to date before it reads another signature or checks a policy. The installed release must be able to read them before it can do anything else.

These tables form a contract space of their own. Users write nothing for it and are asked nothing. On PostgreSQL, the tables stand in a schema `prisma`, in which a user's contract can't declare any ([ADR 339](../../../architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma's%20own%20tables.md)).

The migrations for these tables come from the installed package, and not from the repository. Otherwise, somebody who upgrades Prisma ORM and deploys could run an old copy, and the tables wouldn't fit the release.

The policies don't prevent the update of these tables, because they are about the user's schema. A refused command changes nothing in the tables of the application and its extensions, but it may already have brought Prisma ORM's own tables up to date. Dry runs and commands that only read never change them. `db verify` reports it if they are behind.

Within a major version, the migrations after the first one only add to these tables. While a deploy is in progress, older versions of the application still read them, and a team may go back to an earlier release.

So everything that a contract lists has one owner, who knows how it may change, down to the tables in which Prisma ORM keeps its own records.
