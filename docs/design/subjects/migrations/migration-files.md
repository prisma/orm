---
type: Subject Page
title: "The files of a migration"
description: "What `migration.ts`, `ops.json` and `migration.json` are, why only the two JSON files count, and what protects them. What the snapshot store is for, which files a deploy needs, when a migration may still be corrected, and why old ones stay when they are squashed. For example: a change in `migration.ts` that nobody has run doesn't change what a deploy does. How the operations get into the files belongs to \"Planning a migration\", and what happens in the database to \"Running a migration\"."
x-belongs-to: /design/subjects/migrations.md
x-presents: [POS-109259]
---

# The files of a migration

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

A migration is a change to the database, usually to its schema, that is kept as files in your repository.[^TRM-967784] It is a folder with three files:

[^TRM-967784]: **TRM-967784.** **Migration** A migration is a folder of files with the operations that take a database from one contract to another. *Explained in:* [Glossary](../../glossary.md#migration-noun), [Command line](../command-line.md#command-line), [Migrations](../migrations.md#a-migration-names-the-contracts-before-and-after-it), [Changing a database](changing-a-database.md#changing-a-database)

- **`migration.ts`** is the one that you write in. When you run it with `node`, it writes the other two.[^POS-109259]
- **`ops.json`** has the operations that will run in the database.[^POS-27063]
- **`migration.json`** says from which contract to which the migration leads.[^POS-89381]

[^POS-109259]: **POS-109259.** To bring a change in `migration.ts` into effect, the author has to run the file, because only this writes the change into `ops.json`. *Scope:* Every migration on every target, also after a placeholder was replaced. The author runs it with `node`, then looks at what has changed in `ops.json`, and commits all three files, because the hash in `migration.json` changes, too. `migration plan` and `migration new` write the files the first time. `db migrate` refuses a migration whose `migration.ts` was changed and not run, if the file is there (POS-99938). *Explained in:* [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run), [The commands for migrations](commands.md#a-command-changes-a-database-writes-files-or-only-reads), [Planning a migration](planning.md#--convert-and---backfill-leave-a-place-for-your-own-code)
[^POS-27063]: **POS-27063.** The operations in `ops.json` must be written as they will run, so that nothing is left to be worked out during the run. *Scope:* Every migration on every target. What depends on the contract or on the version of Prisma ORM is worked out when `migration.ts` runs. *Explained in:* [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run), [The commands for migrations](commands.md#refs-log-short-hashes-and--follow-the-example-of-git), [Running a migration](running.md#db-migrate-runs-exactly-the-reviewed-operations), [Structures that recur in the code](../packages-and-layering/recurring-structures.md#opsjson-and-contractjson-are-authoritative-and-not-the-objects-in-memory)
[^POS-89381]: **POS-89381.** A migration must name its `from`-contract and its `to`-contract by their storage hash. *Scope:* Every migration. One from the empty contract has `null` as its `from`. *Explained in:* [Glossary](../../glossary.md#migration-noun), [Data contract](../data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change)

The two JSON files *are* the migration.[^POS-62402] `migration.ts` is the tool with which you write them. So in a review, read `ops.json`. It shows what will happen, while `migration.ts` shows what the author meant.[^POS-937121] Commit all three files, and the folder `migrations/snapshots/` with them.[^POS-689170]

[^POS-62402]: **POS-62402.** A migration must be defined by `migration.json` and `ops.json` alone, and never by the snapshots of its contracts. *Scope:* The identity of a migration and its run, on every target. A run reads snapshots only to evaluate `migration.ts`, if it is there, for the contract that `--to` names, for the newest contract of each extension, and to store contracts in the database.
[^POS-937121]: **POS-937121.** Whoever reviews a migration has to read its `ops.json`, because this file shows what will happen in the database, and `migration.ts` only what the author meant. *Scope:* Every migration, on every target.
[^POS-689170]: **POS-689170.** A team has to commit all three files of a migration, `migration.ts`, `ops.json` and `migration.json`, and the folder `migrations/snapshots/` with them. *Scope:* Every project with migrations, also after a correction of a migration.

Never edit the JSON files. To correct a migration, change `migration.ts` and run it.[^POS-812314] You can do that until a database that allows only migrations, such as production, has run the migration. After that, write a new one.[^POS-313866] [One kind of correction](#you-can-correct-a-migration-until-it-is-deployed) is allowed even then.[^POS-120764]

[^POS-812314]: **POS-812314.** Nobody may edit `ops.json` or `migration.json` by hand: to correct a migration, its author changes `migration.ts` and runs it. *Scope:* Every migration that has a `migration.ts`. `db migrate` refuses a migration whose JSON files were edited, because the hash no longer matches (POS-33344).
[^POS-313866]: **POS-313866.** A migration may be corrected only as long as no database whose change policy permits only migrations has run it, and after that, the team has to write a new one. *Scope:* Every migration, for example until production has run it, because a correction would not arrive in a database that has run the migration already. The one exception is POS-120764. A database that also permits `db update` gets a corrected schema with this command, but no corrected data.
[^POS-120764]: **POS-120764.** A migration that has run in a database which permits only migrations may still be corrected if it goes on ending at the same contract, the databases that have run it have the same schema as with the correction, and their data needs no correction. *Scope:* Every target. An example is a conversion that is to read a value which only a later database has. In every other case, POS-313866 applies. *Explained in:* [Running a migration](running.md#after-a-failed-run-correct-the-cause-and-run-the-same-command-again)

The example is the migration `tidy_parcels` from [Planning a migration](planning.md). It leads from contract F to G, and among other things converts the weight of a parcel from a text in kilograms to a whole number of grams. The author has written this conversion in SQL, and has opened a pull request.

## `db migrate` runs `ops.json`, and not `migration.ts`

`ops.json` is the result of `migration.ts`, a program with which an author writes operations comfortably. `db migrate` runs the operations in `ops.json` and no others.[^POS-52617]

[^POS-52617]: **POS-52617.** What `db migrate` runs against the database must come from `ops.json` alone. *Scope:* Every migration on every target. `migration.ts` is evaluated only before the run, for the comparison in POS-99938. *Explained in:* [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run), [Running a migration](running.md#db-migrate-runs-exactly-the-reviewed-operations), [Structures that recur in the code](../packages-and-layering/recurring-structures.md#opsjson-and-contractjson-are-authoritative-and-not-the-objects-in-memory)

The list counts, and not the program, for four reasons ([ADR 192](../../../architecture%20docs/adrs/ADR%20192%20-%20ops.json%20is%20the%20migration%20contract.md)):

- **It does the same everywhere.** What a program does can depend on the installed packages, the environment or the version of Node.js. A finished SQL statement doesn't.[^ASM-642566]
- **A reviewer sees what will happen.** The conversion of the weight stands in `ops.json` as production will run it.[^POS-882236]
- **No program of an author decides what runs in production.** Whatever somebody changes in `migration.ts` has to pass through `ops.json`, which is reviewed, and protected by a hash.[^POS-52617]
- **Other programs can run a migration, too.** They only have to read JSON and reach the database. They need no TypeScript, and not even Node.js.[^POS-180337]

[^ASM-642566]: **ASM-642566.** What a program such as a TypeScript file gives can depend on the installed packages, on the environment and on the day on which it runs. *Explained in:* [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run)
[^POS-882236]: **POS-882236.** The migration that was reviewed must be the one that runs on every database. *Scope:* Every target, from staging to production. *Explained in:* [Principles](../../principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run)
[^POS-180337]: **POS-180337.** A program without TypeScript must be able to run a migration, because it only has to read the two JSON files and reach the database. *Scope:* Every migration on every target. Not even Node.js is necessary.

If `db migrate` ran `migration.ts`, `ops.json` would be a mere copy of the last result, and a reviewer couldn't rely on it. So we decided against that.[^POS-52617]

`migration plan` writes `migration.ts` and `ops.json` together, from one plan, so they agree from the start.[^POS-83248] `migration.ts` has the same form for every database, a class with a list of operations.[^POS-47372]

[^POS-83248]: **POS-83248.** The operations and the `migration.ts` that `migration plan` writes must come from one and the same plan. *Scope:* Every target. *Explained in:* [The planner and the runner](planner-and-runner.md#the-planner-never-guesses-what-the-author-meant)
[^POS-47372]: **POS-47372.** `migration.ts` must have the same form for every database: a class whose operations are written in TypeScript. *Scope:* Every migration that a command writes, on every target. *Explained in:* [Migrations](../migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration), [Planning a migration](planning.md#--convert-and---backfill-leave-a-place-for-your-own-code)

`ops.json` can be an empty list. If two contracts differ, but nothing has to be done in the database, `migration plan` writes a migration without operations. It says so, because you would expect that something happens. (If there is no earlier contract either, it refuses, because there is nothing to create.[^POS-20981]) A migration that still has a [placeholder](planning.md#--convert-and---backfill-leave-a-place-for-your-own-code) has an empty list, too, but that one isn't finished.[^POS-48458]

[^POS-20981]: **POS-20981.** If two contracts differ and the planner finds nothing to do, `migration plan` must write a migration without operations, and say so. *Scope:* Every target, for contracts with different storage hashes. A plan without an earlier contract is refused instead if it would have no operations.
[^POS-48458]: **POS-48458.** Every migration on disk must carry the hash of its content, so there is no draft of a migration. *Scope:* Every migration that a command writes. The hash covers the operations, the storage hashes of both contracts, its date, and the data invariants that it provides, because these decide which refs it can satisfy. If a placeholder is not filled yet, `ops.json` is an empty list. `db migrate` then refuses the migration if `migration.ts` is there. Without the file, it runs no operation, and fails at the end, because the schema doesn't satisfy the contract. *Explained in:* [Planning a migration](planning.md#--convert-and---backfill-leave-a-place-for-your-own-code), [Checking a migration before the deploy](previewing.md#migration-check-finds-faults-in-the-files-without-a-database), [Running a migration](running.md#db-migrate-first-checks-the-files-the-migration-graph-and-the-database)

## The migration hash shows whether the JSON files were changed

With the *[migration hash](../../glossary.md#migration-hash)*, whoever runs a migration can check that it is still the one that was written.[^TRM-647839] The hash is in `migration.json`, and is computed from the operations, the storage hashes of the two contracts, the date, and the ids of the data changes.[^POS-48458] The ids are included because a [ref can require them](refs.md). With other ids, it would be another migration. Each command that writes a migration also writes its hash. So there is no migration without one, not even as a draft.

[^TRM-647839]: **TRM-647839.** **Migration hash** The migration hash is the hash of the content of a migration, its operations and its manifest, and identifies it. *Explained in:* [Glossary](../../glossary.md#migration-hash), [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run)

If the hash doesn't match, `db migrate` refuses.[^POS-33344] Then a file is damaged or incomplete, or somebody has edited it by hand. If a database has run the migration, restore the files from Git, so that they are again the ones that it has run. Otherwise, you can also run `migration.ts` again.[^POS-213026]

[^POS-33344]: **POS-33344.** `db migrate` must refuse a migration whose content does not match the hash that it carries. *Scope:* Every migration on every target, before the run changes anything but Prisma's own tables, which are brought up to date first. *Explained in:* [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run), [Contract spaces](contract-spaces.md#the-repository-has-a-copy-of-each-extensions-contract-and-migrations), [Running a migration](running.md#db-migrate-first-checks-the-files-the-migration-graph-and-the-database)
[^POS-213026]: **POS-213026.** If the files of a migration no longer match its hash, the team has to restore them from Git if a database has run the migration, and may otherwise run `migration.ts` again. *Scope:* Every migration. A file is then damaged or incomplete, or somebody has edited it by hand. The restored files are again the ones that the database has run.

Besides the date, the hash covers only what the migration does to a database. So if you rename a relation in your models, give the folder another name, or format `migration.ts` anew, the hash stays the same, and every migration remains valid[^POS-660213] ([ADR 199](../../../architecture%20docs/adrs/ADR%20199%20-%20Storage-only%20migration%20identity.md)).

[^POS-660213]: **POS-660213.** Besides its date, the hash of a migration must cover only what the migration does to a database, so that every other change leaves the migration valid. *Scope:* Every migration on every target. Examples of such changes are another name for a relation in the models, another name for the folder, and a new format of `migration.ts`.

## `db migrate` refuses if `migration.ts` and `ops.json` differ

If `migration.ts` is there, `db migrate` works out from it what `ops.json` should contain, and refuses if the two differ.[^POS-99938] It uses the result for nothing else.[^POS-52617]

[^POS-99938]: **POS-99938.** If `migration.ts` is there, `db migrate` must evaluate it before the run, and refuse if what it emits differs from `ops.json`. *Scope:* Every migration with this file. A deploy can leave it out, and nothing of it is ever run against the database (POS-52617). *Explained in:* [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run), [Checking a migration before the deploy](previewing.md#migration-check-finds-faults-in-the-files-without-a-database), [Running a migration](running.md#db-migrate-first-checks-the-files-the-migration-graph-and-the-database)

This check finds a mistake that the hash can't show. The author improves the conversion in `migration.ts`, forgets to run the file, and commits. `ops.json` still has the old conversion. Nobody has touched it, so its hash is right.[^POS-109259]

If `db migrate` refuses for this reason, run `migration.ts`, look at what has changed in `ops.json`, and commit all three files, because `migration.json` has a new hash now.[^POS-109259] [^POS-689170]

Don't rely on `migration check` to find this mistake. Among the faults that it reports, there is none for it.[^POS-331453] A [dry run](previewing.md) on the pull request finds it.[^POS-79473]

[^POS-331453]: **POS-331453.** `migration check` must report migrations that are damaged or incomplete, gaps in the migration graph, and refs to a contract at which no migration starts or ends. *Scope:* All migrations of the project. It doesn't report a placeholder in `migration.ts` that is still open, or a change in this file that never reached `ops.json`: `db migrate --dry-run` refuses both if the file is there. *Explained in:* [Migrations](../migrations.md#prisma-orm-reports-mistakes-early-and-says-what-to-do-next), [The commands for migrations](commands.md#migration-check-checks-the-files-and-db-verify-a-database), [Planning a migration](planning.md#migration-plan-starts-only-from-the-contract-of-another-migration), [Checking a migration before the deploy](previewing.md), [Checking a migration before the deploy: Checking a migration before the deploy](previewing.md#checking-a-migration-before-the-deploy), [Checking a migration before the deploy: `migration check` finds faults in the files, without a database](previewing.md#migration-check-finds-faults-in-the-files-without-a-database), [Checking a migration before the deploy: Prisma ORM checks migrations without a shadow database](previewing.md#prisma-orm-checks-migrations-without-a-shadow-database), [Refs](refs.md#a-ref-always-names-a-contract-that-the-repository-has)
[^POS-79473]: **POS-79473.** `db migrate --dry-run` must refuse, with the same error code, whatever `db migrate` would refuse before it runs its first operation. *Scope:* Every target, with two exceptions. It doesn't check whether the server has the capabilities that the contract requires. And on a database whose Prisma tables are still where a release candidate kept them, it refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, which doesn't stop the run itself. *Explained in:* [What a script can rely on: Exit code `2` means failure, and `4` to `99` a found problem](../command-line/what-a-script-can-rely-on.md#exit-code-2-means-failure-and-4-to-99-a-found-problem), [What a script can rely on: In a typical pipeline, only `db migrate` changes a database](../command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Errors](../errors.md#prisma-orm-reports-a-mistake-as-early-as-it-can), [Migrations](../migrations.md#prisma-orm-reports-mistakes-early-and-says-what-to-do-next), [The commands for migrations](commands.md#a-command-changes-a-database-writes-files-or-only-reads), [Checking a migration before the deploy](previewing.md), [Checking a migration before the deploy: Checking a migration before the deploy](previewing.md#checking-a-migration-before-the-deploy), [Checking a migration before the deploy: `db migrate --dry-run` lists the migrations that the deploy will run](previewing.md#db-migrate---dry-run-lists-the-migrations-that-the-deploy-will-run), [Checking a migration before the deploy: There is no dry run without the database](previewing.md#there-is-no-dry-run-without-the-database)

## The folder `migrations/snapshots/` keeps the contracts of your migrations

The *snapshot store* is the folder `migrations/snapshots/` in your repository. It contains the contracts at which your migrations start and end, and those that your refs name, each one once and with its types.[^TRM-437575] `migration plan` reads there the contract from which it plans.[^POS-821375] `migration.ts` takes its types from there. So an old migration still fits its own contracts when your models have long moved on.[^POS-489311] The types are made from the contract in the same folder, so they always fit it.[^POS-39800]

[^TRM-437575]: **TRM-437575.** **Snapshot store** The snapshot store is the folder `migrations/snapshots/` of a repository, which holds the contracts that migrations and refs name. *Explained in:* [Glossary](../../glossary.md#contract-store)
[^POS-821375]: **POS-821375.** `migration plan` must work out what has to change by comparing two contracts. *Scope:* Every target. The user must say on the command line what the two contracts alone don't show. *Explained in:* [Data contract](../data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change), [Migrations](../migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration), [Planning a migration](planning.md), [Planning a migration: Planning a migration](planning.md#planning-a-migration), [Planning a migration: `migration plan` compares two contracts, and needs no database](planning.md#migration-plan-compares-two-contracts-and-needs-no-database)
[^POS-489311]: **POS-489311.** `migration.ts` must take its contracts and their types from the snapshots of the contracts at which the migration starts and ends, so that an old migration still fits them when the models have changed. *Scope:* Every migration that a command writes, on every target.
[^POS-39800]: **POS-39800.** The types in a snapshot must be generated from the contract in the same snapshot. *Scope:* `contract.d.ts` in the snapshot store, in every contract space. It is never copied from the one that `contract emit` has written.

Snapshots aren't part of a migration. If one is missing, no migration has changed, and their hashes are right.[^POS-62402] Still, don't delete them. Without a snapshot, you can't plan a migration that starts at this contract. And a `migration.ts` that needs it can't be evaluated any more, neither by you nor by `db migrate`, if the file is there.[^POS-860331]

[^POS-860331]: **POS-860331.** A team must not delete a snapshot from `migrations/snapshots/`, although it is no part of a migration, because without it no migration can be planned from this contract, and a `migration.ts` that imports it can't be evaluated. *Scope:* Every snapshot whose contract a migration or a ref names. `db migrate` evaluates `migration.ts`, too, if the file is there.

The snapshots are for people who write migrations. The [contract store](running.md#the-ledger-never-decides-which-migrations-run), which has a similar name, is in the database, and is for tools that show its history.[^TRM-161012]

[^TRM-161012]: **TRM-161012.** **Contract store** The contract store is the place in a database that keeps the contracts of the migrations that were run there, one copy for each storage hash. *Explained in:* [Glossary](../../glossary.md#contract-store), [Running a migration](running.md#the-ledger-never-decides-which-migrations-run)

## A deploy needs the JSON files, and can leave out `migration.ts`

A deploy runs a migration from its two JSON files[^POS-62402], and also reads the contract of your code. If you pack an image for the deploy, it has to contain:

- the configuration of Prisma ORM, `contract.json`, and the two JSON files of each migration[^POS-761176]
- if you deploy with `--to production`, the file of this ref, and the snapshot of the contract that it names
- for each extension, its whole folder under `migrations/`, and the snapshot of its newest contract. The file `refs/head.json` in this folder names it
- all snapshots, if you have told Prisma ORM to [keep every contract in the database](running.md#the-ledger-never-decides-which-migrations-run)

[^POS-761176]: **POS-761176.** An image for a deploy with `db migrate` has to contain the config of Prisma ORM, `contract.json`, the two JSON files of each migration, and for each extension its folder in `migrations/` with the snapshot of its newest contract. *Scope:* Every deploy that packs its files. With `--to <ref>`, it also needs the file of the ref and the snapshot of the contract that the ref names. With `db.ledgerContracts: true`, it needs all snapshots, and with `migration.ts`, the snapshots that this file imports.

A deploy can leave out `migration.ts`.[^POS-99938] Then no code from a migration is evaluated in the deploy. But then it can't notice two mistakes beforehand. If somebody has edited the file and not run it, the old operations run. If a placeholder is still open, no operation of this migration runs, and the deploy fails at the end, because the schema doesn't satisfy the new contract. A [dry run](previewing.md) on the pull request, where the file is there, finds both.[^POS-664892] If you ship the file, also ship the snapshots that it imports.[^POS-761176]

[^POS-664892]: **POS-664892.** A team that leaves `migration.ts` out of its deploy has to run `db migrate --dry-run` on the pull request, where the file is there, because the deploy then doesn't notice beforehand that the file was changed and not run, or that a placeholder is open. *Scope:* Every target. In the first case, the old operations run. In the second, no operation of the migration runs, and the deploy fails at the end, because the schema doesn't satisfy the new contract. *Explained in:* [Planning a migration](planning.md#--convert-and---backfill-leave-a-place-for-your-own-code)

## You can correct a migration until it is deployed

You can correct a migration as long as it hasn't run in a database whose [change policy](policies.md) allows only migrations, such as production. After that, write a new one, because your correction would not arrive in that database.[^POS-313866] (The one exception is described below.) `db migrate` compares contracts, and not files. If a database has run a migration, `db migrate` goes on from the contract that it has reached.[^POS-84180]

[^POS-84180]: **POS-84180.** Commands must find out from the contract signature where a database is, and never from the ledger, which is a log of how it got there. *Scope:* Finding a path and running migrations, on every target. The ledger may explain an error, and show in `migration status` and `migration log` which migrations ran. The exception is the Prisma contract space, where a release may read the ledger if it meets a database that a later release has already changed. *Explained in:* [Glossary](../../glossary.md#ledger), [Migrations](../migrations.md#the-signature-says-which-contract-a-database-was-checked-against), [The commands for migrations](commands.md#you-name-a-contract-by-hash-ref-or-migration), [Checking a migration before the deploy](previewing.md#there-is-no-dry-run-without-the-database), [Refs: Refs](refs.md#refs), [Refs: A ref such as `production` names the contract for the next deploy](refs.md#a-ref-such-as-production-names-the-contract-for-the-next-deploy), [Refs: A ref always names a contract that the repository has](refs.md#a-ref-always-names-a-contract-that-the-repository-has), [Running a migration: Running a migration](running.md#running-a-migration), [Running a migration: The ledger never decides which migrations run](running.md#the-ledger-never-decides-which-migrations-run), [Verifying and signing a database: Verifying and signing a database](verifying.md#verifying-and-signing-a-database), [Verifying and signing a database: `db sign` signs a database only if it satisfies the contract](verifying.md#db-sign-signs-a-database-only-if-it-satisfies-the-contract)

A database that also allows `db update` gets the corrected schema with this command, but not corrected data.[^POS-270445] If a wrong conversion has already changed rows in a shared database, a new migration has to correct them.

[^POS-270445]: **POS-270445.** `db update` makes none of the changes of data that the migrations of a project contain, so whoever uses it has to make those that the database needs in another way. *Scope:* The application's contract space, on every target, also if the schema is right afterwards. If a wrong conversion has already changed the rows of a shared database, a new migration has to correct them. *Explained in:* [Changing a database: Changing a database](changing-a-database.md#changing-a-database), [Changing a database: After trying things out with `db update`, plan one migration](changing-a-database.md#after-trying-things-out-with-db-update-plan-one-migration)

You can correct your own new migration even if your development database has run it.[^POS-313866] How you do it depends on the contract:

- **The contract stays the same,** for example because a query was wrong. Change `migration.ts` and run it. The rows that the wrong query has changed in your own database stay as they are.[^POS-394526]
- **The contract changes,** for example because the weight is to be a `BigInt`. Copy the SQL that you have written, delete the migration, and plan it again. If you have planned with `--advance-ref`, first put the ref back. Then bring your database along with `db update`.

[^POS-394526]: **POS-394526.** To correct a migration of their own that only their development database has run, authors have to change `migration.ts` and run it if the contract stays the same, and to delete the migration and plan it again if the contract changes. *Scope:* Every target. Before deleting it, the author copies the SQL that was written by hand, and puts the ref back if the migration was planned with `--advance-ref`. Afterwards, `db update` brings the development database along. Rows that a wrong query has changed there stay as they are. *Explained in:* [Changing a database](changing-a-database.md#to-undo-a-migration-plan-a-new-one-that-leads-back)

If production has run the migration, leave its files as they are. They are the record of what was done there.[^POS-843175] If the weights turned out wrong, write a new migration that corrects them.[^POS-313866]

[^POS-843175]: **POS-843175.** The files of a migration must be kept for good once it has run in a database that matters. *Scope:* Every project. They are the record of what was done there, and say what other databases may still have to do.

If the old migration would do harm in another database that still has to run it, write one that leads around it. The new one starts at the same contract as the old one and ends at the newest contract. Copy the data changes that the database needs into it. Then look at a dry run on this database, to see that the deploy takes the new path.[^POS-359202]

[^POS-359202]: **POS-359202.** If a migration that production has run would do harm in another database which still has to run it, the team has to write a further one that leads around it, from the same start to the newest contract. *Scope:* Every target. The author copies the changes of data that this database needs into the new migration, and looks at a dry run on it to see that the deploy takes the new path.

There is one exception: you may correct a migration even if it has run in a database that allows only migrations, such as staging, if three things are true: it still ends at the same contract, the databases that have run it have the same schema as with the correction, and their data needs no correction.[^POS-120764] Suppose that staging allows only migrations. `tidy_parcels` has run there, but stops in production at a parcel with the weight `1.2 kg`. The author changes the conversion so that it can read this. Staging had no such parcel, so for staging nothing would have been different.

To find out whether a database has run a migration, look at its signature: at the contract in it, for example with `migration status`, and for a migration that changes only data, at the data invariants. Don't go by the ledger. `db sign` and `db update` can bring a database past a migration that it never ran.[^POS-980551] If you can't look, assume that production has run everything on the main branch.

[^POS-980551]: **POS-980551.** Whoever wants to know whether a database has run a migration has to look at its contract signature, and not at the ledger. *Scope:* Every target. The signature shows the contract, for example with `migration status`, and the data invariants, which show it for a migration that changes only data. `db sign` and `db update` can bring a database past a migration that it never ran. If nobody can look, the team assumes that production has run everything on the main branch.

If somebody deletes a migration that a database has run, or plans it again, the signature of this database may name [a contract at which no migration starts or ends](changing-a-database.md#you-can-bring-a-database-back-into-the-migration-graph-without-a-reset).[^POS-62109]

[^POS-62109]: **POS-62109.** `db migrate` must refuse, before it runs an operation, if a signature in the database names a contract that is not in the migration graph of its contract space. *Scope:* Every contract space, on every target, also in a dry run. The error is `MIGRATION.SIGNATURE_NOT_IN_GRAPH`. An extension that ships no migrations is the exception. `migration status` only warns. *Explained in:* [ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)

## Squashing combines many migrations into a new one, and keeps them

*Squashing* means to write one new migration with the same result as a whole range of old ones, which stay in the repository. A new database then gets there in one step.[^POS-29917] Without it, each new database runs all migrations of the project, and after some years, these may be hundreds.

[^POS-29917]: **POS-29917.** Prisma is meant to suggest squashing when the migration graph grows or gets old: one new migration with the same result as a range of them. *Scope:* Every project. It is only a suggestion, and a team can tune it or turn it off. New environments take the squashed migration, and a database that is already on the way continues along the originals, which are kept.

The old migrations stay. A database in the middle of the range is at a contract from which only the old migrations lead on, so it goes on with these[^POS-217591] ([ADR 001](../../../architecture%20docs/adrs/ADR%20001%20-%20Migrations%20as%20Edges.md)).

[^POS-217591]: **POS-217591.** Whoever squashes migrations must keep the old ones, because a database in the middle of the range can go on only with these. *Scope:* Every project. Only a database that is at the start of the squashed migration, such as a new one, can run that one.

We want Prisma ORM to suggest squashing when a project has many migrations or old ones, but never to do it unasked. A team should be able to change when it suggests this, or to turn it off ([ADR 102](../../../architecture%20docs/adrs/ADR%20102%20-%20Squash-first%20policy%20%26%20squash%20advisor.md)).[^POS-29917]

The files of a migration are kept for good once it has run in a database that matters. They say what was done there, and what other databases may still have to do.[^POS-843175]
