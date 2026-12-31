---
type: Subject Page
title: "The files of a migration"
description: "What `migration.ts`, `ops.json` and `migration.json` are, why only the two JSON files count, and what protects them. What the snapshot store is for, which files a deploy needs, when a migration may still be corrected, and why old ones stay when they are squashed. For example: a change in `migration.ts` that nobody has run doesn't change what a deploy does. How the operations get into the files belongs to \"Planning a migration\", and what happens in the database to \"Running a migration\"."
x-belongs-to: /design/subjects/migrations.md
---

# The files of a migration

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

A migration is a change to the database, usually to its schema, that is kept as files in your repository. It is a folder with three files:

- **`migration.ts`** is the one that you write in. When you run it with `node`, it writes the other two.
- **`ops.json`** has the operations that will run in the database.
- **`migration.json`** says from which contract to which the migration leads.

The two JSON files *are* the migration. `migration.ts` is the tool with which you write them. So in a review, read `ops.json`. It shows what will happen, while `migration.ts` shows what the author meant. Commit all three files, and the folder `migrations/snapshots/` with them.

Never edit the JSON files. To correct a migration, change `migration.ts` and run it. You can do that until a database that allows only migrations, such as production, has run the migration. After that, write a new one. [One kind of correction](#you-can-correct-a-migration-until-it-is-deployed) is allowed even then.

The example is the migration `tidy-parcels` from [Planning a migration](planning.md). It leads from contract F to G, and among other things converts the weight of a parcel from a text in kilograms to a whole number of grams. The author has written this conversion in SQL, and has opened a pull request.

## `db migrate` runs `ops.json`, and not `migration.ts`

`ops.json` is the result of `migration.ts`, a program with which an author writes operations comfortably. `db migrate` runs the operations in `ops.json` and no others.

The list counts, and not the program, for four reasons ([ADR 192](../../../architecture%20docs/adrs/ADR%20192%20-%20ops.json%20is%20the%20migration%20contract.md)):

- **It does the same everywhere.** What a program does can depend on the installed packages, the environment or the version of Node.js. A finished SQL statement doesn't.
- **A reviewer sees what will happen.** The conversion of the weight stands in `ops.json` as production will run it.
- **No program of an author decides what runs in production.** Whatever somebody changes in `migration.ts` has to pass through `ops.json`, which is reviewed, and protected by a hash.
- **Other programs can run a migration, too.** They only have to read JSON and reach the database. They need no TypeScript, and not even Node.js.

If `db migrate` ran `migration.ts`, `ops.json` would be a mere copy of the last result, and a reviewer couldn't rely on it. So we decided against that.

`migration plan` writes `migration.ts` and `ops.json` together, from one plan, so they agree from the start. `migration.ts` has the same form for every database, a class with a list of operations.

`ops.json` can be an empty list. If two contracts differ, but nothing has to be done in the database, `migration plan` writes a migration without operations. It says so, because you would expect that something happens. (If there is no earlier contract either, it refuses, because there is nothing to create.) A migration that still has a [placeholder](planning.md#--convert-and---backfill-leave-a-place-for-the-authors-code-in-migrationts) has an empty list, too, but that one isn't finished.

## The migration hash shows whether the JSON files were changed

With the *[migration hash](../../glossary.md#migration-hash)*, whoever runs a migration can check that it is still the one that was written. The hash is in `migration.json`, and is computed from the operations, the storage hashes of the two contracts, the date, and the ids of the data changes. The ids are included because a [ref can require them](refs.md). With other ids, it would be another migration. Each command that writes a migration also writes its hash. So there is no migration without one, not even as a draft.

If the hash doesn't match, `db migrate` refuses. Then a file is damaged or incomplete, or somebody has edited it by hand. If a database has run the migration, restore the files from Git, so that they are again the ones that it has run. Otherwise, you can also run `migration.ts` again.

Besides the date, the hash covers only what the migration does to a database. So if you rename a relation in your models, give the folder another name, or format `migration.ts` anew, the hash stays the same, and every migration remains valid ([ADR 199](../../../architecture%20docs/adrs/ADR%20199%20-%20Storage-only%20migration%20identity.md)).

## `db migrate` refuses if `migration.ts` would write other operations than `ops.json` has

If `migration.ts` is there, `db migrate` works out from it what `ops.json` should contain, and refuses if the two differ. It uses the result for nothing else.

This check finds a mistake that the hash can't show. The author improves the conversion in `migration.ts`, forgets to run the file, and commits. `ops.json` still has the old conversion. Nobody has touched it, so its hash is right.

If `db migrate` refuses for this reason, run `migration.ts`, look at what has changed in `ops.json`, and commit all three files, because `migration.json` has a new hash now.

Don't rely on `migration check` to find this mistake. Among the faults that it reports, there is none for it. A [dry run](previewing.md) on the pull request finds it.

## The folder `migrations/snapshots/` keeps the contracts of your migrations

The *snapshot store* is the folder `migrations/snapshots/` in your repository. It contains the contracts at which your migrations start and end, and those that your refs name, each one once and with its types. `migration plan` reads there the contract from which it plans. `migration.ts` takes its types from there. So an old migration still fits its own contracts when your models have long moved on. The types are made from the contract in the same folder, so they always fit it.

Snapshots aren't part of a migration. If one is missing, no migration has changed, and their hashes are right. Still, don't delete them. Without a snapshot, you can't plan a migration that starts at this contract. And a `migration.ts` that needs it can't be evaluated any more, neither by you nor by `db migrate`, if the file is there.

The snapshots are for people who write migrations. The [contract store](running.md#the-ledger-the-record-of-past-changes-never-decides-which-migrations-run), which has a similar name, is in the database, and is for tools that show its history.

## A deploy needs the JSON files, and can leave out `migration.ts`

A deploy runs a migration from its two JSON files, and also reads the contract of your code. If you pack an image for the deploy, it has to contain:

- the configuration of Prisma ORM, `contract.json`, and the two JSON files of each migration
- if you deploy with `--to production`, the file of this ref, and the snapshot of the contract that it names
- for each extension, its whole folder under `migrations/`, and the snapshot of its newest contract. The file `refs/head.json` in this folder names it
- all snapshots, if you have told Prisma ORM to [keep every contract in the database](running.md#the-ledger-the-record-of-past-changes-never-decides-which-migrations-run)

A deploy can leave out `migration.ts`. Then no code from a migration is evaluated in the deploy. But then it can't notice two mistakes beforehand. If somebody has edited the file and not run it, the old operations run. If a placeholder is still open, no operation of this migration runs, and the deploy fails at the end, because the schema doesn't satisfy the new contract. A [dry run](previewing.md) on the pull request, where the file is there, finds both. If you ship the file, also ship the snapshots that it imports.

## You can correct a migration until it is deployed

You can correct a migration as long as it hasn't run in a database whose [change policy](policies.md) allows only migrations, such as production. After that, write a new one, because your correction would not arrive in that database. (The one exception is described below.) `db migrate` compares contracts, and not files. If a database has run a migration, `db migrate` goes on from the contract that it has reached.

A database that also allows `db update` gets the corrected schema with this command, but not corrected data. If a wrong conversion has already changed rows in a shared database, a new migration has to correct them.

You can correct your own new migration even if your development database has run it. How you do it depends on the contract:

- **The contract stays the same,** for example because a query was wrong. Change `migration.ts` and run it. The rows that the wrong query has changed in your own database stay as they are.
- **The contract changes,** for example because the weight is to be a `BigInt`. Copy the SQL that you have written, delete the migration, and plan it again. If you have planned with `--advance-ref`, first put the ref back. Then bring your database along with `db update`.

If production has run the migration, leave its files as they are. They are the record of what was done there. If the weights turned out wrong, write a new migration that corrects them.

If the old migration would do harm in another database that still has to run it, write one that leads around it. The new one starts at the same contract as the old one and ends at the newest contract. Copy the data changes that the database needs into it. Then look at a dry run on this database, to see that the deploy takes the new path.

There is one exception: you may correct a migration even if it has run in a database that allows only migrations, such as staging, if three things are true: it still ends at the same contract, the databases that have run it have the same schema as with the correction, and their data needs no correction. Suppose that staging allows only migrations. `tidy-parcels` has run there, but stops in production at a parcel with the weight `1.2 kg`. The author changes the conversion so that it can read this. Staging had no such parcel, so for staging nothing would have been different.

To find out whether a database has run a migration, look at its signature: at the contract in it, for example with `migration status`, and for a migration that changes only data, at the data invariants. Don't go by the ledger. `db sign` and `db update` can bring a database past a migration that it never ran. If you can't look, assume that production has run everything on the main branch.

If somebody deletes a migration that a database has run, or plans it again, the signature of this database may name [a contract at which no migration starts or ends](changing-a-database.md#if-the-contract-in-a-databases-signature-is-in-none-of-your-migrations-the-database-needs-no-reset).

## Squashing writes one new migration with the same result as many old ones, and keeps the old ones

*Squashing* means to write one new migration with the same result as a whole range of old ones. A new database then gets there in one step. Without it, each new database runs all migrations of the project, and after some years, these may be hundreds.

The old migrations stay. A database in the middle of the range is at a contract from which only the old migrations lead on, so it goes on with these ([ADR 001](../../../architecture%20docs/adrs/ADR%20001%20-%20Migrations%20as%20Edges.md)).

We want Prisma ORM to suggest squashing when a project has many migrations or old ones, but never to do it unasked. A team should be able to change when it suggests this, or to turn it off ([ADR 102](../../../architecture%20docs/adrs/ADR%20102%20-%20Squash-first%20policy%20%26%20squash%20advisor.md)).

The files of a migration are kept for good once it has run in a database that matters. They say what was done there, and what other databases may still have to do.
