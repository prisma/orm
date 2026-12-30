---
type: Subject Page
title: "Running a migration"
description: "What `db migrate` guarantees while it runs: which path it takes, what it checks before, during and after, what a run leaves behind if it stops, how two runs at the same time are dealt with, and which part of Prisma ORM is responsible for what. For example: a postcheck may pass beforehand only if the whole effect of its operation is already there. What a database permits belongs to \"Changing a database\"."
x-presents: [POS-61871]
x-belongs-to: /design/subjects/migrations.md
---

# Running a migration

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md).

`db migrate` runs the migrations that a database still needs. It checks each of their operations in the database, and after each migration it writes into the [contract signature](../../glossary.md#contract-signature) which [contract](../../glossary.md#contract) the database now satisfies. **A migration that doesn't do what it promises can't change the signature:** it is written only after the checks have passed, and at the end of the run, the whole schema is compared with the contract as well.[^POS-43362] So if a run stops, because a query fails or the connection breaks, the signature still says where the next run has to begin. So the safety of a migration comes from three things: the checks before and after its operations, operations that can be run again, and the signature in the database.[^POS-48552]

[^POS-43362]: **POS-43362.** A migration that doesn't do what it promises must not change the signature: the signature may name a contract only if the schema satisfies it. *Applies to:* Every contract space, on every target, in every command that signs. The exception is the Prisma contract space, because introspection hides its tables. For a contract in the middle of a path, `db migrate` relies on the checks of the operations. *Why:* [Migrations](../migrations.md), [Migrations: `db migrate` checks the database before and after each operation](../migrations.md#db-migrate-checks-the-database-before-and-after-each-operation)
[^POS-48552]: **POS-48552.** The safety of a migration must come from the checks before and after its operations, from operations that can be run again, and from the contract signature in the database. *Applies to:* Every target. It does not rest on a history of what was once run, or on trying the migration in another database first.

## Before the first operation

**`db migrate` takes a path through the [migration graph](../migrations.md): the migrations that a database needs, in their order.** The path starts at the contract that the signature names. A database without a signature counts as satisfying only the empty contract. A database that already has tables gets its signature from `db sign` first. The path ends at the contract that `--to` names, or else at the project's present one. It is the shortest. If `--to` names a [ref](refs.md), the path must also provide the [data invariants](../../glossary.md#invariant) that the ref requires and the signature doesn't list yet.[^POS-30677] If no path provides them, the command refuses. If two are equally short, a fixed rule decides, so the same files give the same path everywhere ([ADR 208](../../../architecture%20docs/adrs/ADR%20208%20-%20Invariant-aware%20migration%20routing.md)).

[^POS-30677]: **POS-30677.** `db migrate` must take a path whose migrations provide every data invariant that the target requires and the signature does not record yet. *Applies to:* Every contract space, on every target. If there is no such path, the command refuses. *Why:* [Migrations](../migrations.md#db-migrate-runs-the-migrations-that-a-database-still-needs)

If the project uses extensions, each has a path and a signature of its own, and one run takes them all, [the extensions first](contract-spaces.md#extensions-come-first).

**The path never comes from the [ledger](../../glossary.md#ledger),** the log of what changed the database and when. Prisma ORM only appends to it, but its lifecycle belongs to the user, who may clean it up, so no decision may depend on a row being there. The signature says which contract the database satisfies, and the ledger how it got there.[^POS-84180] It shows the history in `migration log` and explains errors. Only for [Prisma's own tables](contract-spaces.md#prismas-own-tables) may a release read it, if it meets a database that a later release has already changed.

[^POS-84180]: **POS-84180.** Commands must find out from the contract signature where a database is, and never from the ledger, which is a log of how it got there. *Applies to:* Finding a path and running migrations, on every target. The ledger may explain an error, and show in `migration status` and `migration log` which migrations ran. The exception is the Prisma contract space, where a release may read the ledger if it meets a database that a later release has already changed. *Why:* [Migrations](../migrations.md#each-database-records-which-contract-it-satisfies)

**A run refuses before its first operation** if the signature names a contract outside the migration graph,[^POS-62109] if a migration doesn't match its migration hash[^POS-33344] or its `migration.ts`,[^POS-99938] or still has a placeholder,[^POS-48458] if the server lacks a capability that the contract requires, or if the [change policy or the data protection policy](changing-a-database.md#which-changes-a-database-allows) of the database forbids it.[^POS-86008][^POS-79931] By then, it has changed nothing but, if necessary, Prisma's own tables.[^POS-35999]

[^POS-62109]: **POS-62109.** `db migrate` must refuse, before it runs an operation, if a signature in the database names a contract that is not in the migration graph of its contract space. *Applies to:* Every contract space, on every target, also in a dry run. An extension that ships no migrations is the exception. `migration status` only warns. *Why:* [ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)
[^POS-33344]: **POS-33344.** `db migrate` must refuse a migration whose content does not match the hash that it carries. *Applies to:* Every migration on every target, before the run changes anything but Prisma's own tables, which are brought up to date first. *Why:* [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run)
[^POS-99938]: **POS-99938.** If `migration.ts` is there, `db migrate` must evaluate it before the run, and refuse if what it emits differs from `ops.json`. *Applies to:* Every migration with this file. A deploy can leave it out, and nothing of it is ever run against the database (POS-52617). *Why:* [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run)
[^POS-48458]: **POS-48458.** Every migration on disk must carry the hash of its content, so there is no draft of a migration. *Applies to:* Every migration that a command writes. The hash covers the operations, the storage hashes of both contracts, the data invariants that the migration provides, and its date. If a placeholder is not filled yet, `ops.json` is an empty list, and `db migrate` refuses the migration. *Why:* [Planning a migration](planning.md#every-migration-on-disk-can-be-checked)
[^POS-86008]: **POS-86008.** A command must refuse to change a database if the change policy doesn't permit the strategy that the command uses. *Applies to:* `db migrate` and a Composer deploy need `migrate`. `db init`, `db update`, their dry runs and `db sign` need `reconcile`. The policy of the database counts, or with `--permit-policy-change` the one that the ref declares. The only exception is `db sign --force`. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-79931]: **POS-79931.** Under the level `forbidden`, `db update` must refuse an operation that the setting covers, even with `--delete` or `--allow`, and `db migrate` must refuse a run that contains a migration with one. *Applies to:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. The level of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. A migration that copies the data elsewhere before it drops the original is refused, too: only `--rename`, or `--convert` in `migration plan`, avoids the loss. Raw SQL and a data transform count as a loss only if their recorded class is `destructive`, and never for `accessWidening`. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-35999]: **POS-35999.** A command must check the policies of the database before it runs the first operation on the user's schema. *Applies to:* Every command that changes a database, on every target. Prisma's own tables may have been brought up to date before the check. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

## Every operation is checked before and after

An operation has three phases, and those that change data have the same ones as those that change tables ([ADR 191](../../../architecture%20docs/adrs/ADR%20191%20-%20Generic%20three-phase%20migration%20operation%20envelope.md)):[^POS-49675]

[^POS-49675]: **POS-49675.** `db migrate` must run the checks of each operation before and after it, and compare the schema with the last `to`-contract after the operations. *Applies to:* Every migration on every target. An operation whose postchecks all pass beforehand is skipped, and one without a postcheck never is. The schema is compared once for a contract space, after its last migration, and not for the Prisma contract space, because introspection hides its tables. *Why:* [ADR 364](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)

1. **Precheck:** is what the operation needs there?
2. **Execute.**
3. **Postcheck:** has what it promised happened?

Before an operation runs, `db migrate` also tries its postchecks, and if all of them pass already, it skips the operation. So a run can be repeated. It also puts a duty on whoever writes an operation:

> Before an operation runs, its postchecks may all pass only if its full effect is already there.[^POS-61871]

[^POS-61871]: **POS-61871.** Before an operation runs, its postchecks may all pass only if its full effect is already there. *Applies to:* Every operation on every target, because the runner skips an operation that has postchecks, if they all pass beforehand. Where the full effect cannot be checked, ADR 038 says which weaker check is allowed, and that the comparison at the end of the run finds most of what the checks miss.

Take an operation that changes a default from `open` to `closed`. The postcheck "the column has a default" looks reasonable. But it passes for the old default, too, so the operation would be skipped and never do its work. Where the full effect can't be checked reliably, the operation carries a weaker check or none, and the comparison at the end of the run finds most of what they miss. [ADR 038](../../../architecture%20docs/adrs/ADR%20038%20-%20Operation%20idempotency%20classification%20%26%20enforcement.md) lists these cases. An operation without a postcheck is never skipped, so it runs again when the run is repeated. A skipped operation counts as done, so its migration also provides its data invariant.

## The signature is updated after each migration

After each migration, `db migrate` writes its `to`-contract into the signature. Before each migration, it compares the signature with the `from`-contract.[^POS-72669] For the contracts in the middle of the path, it relies on the checks of the operations. Before it writes the last signature, `db migrate` compares the whole schema with the contract at the end of the path. It makes the same comparison as `db verify` without `--strict`, so the two can't disagree on whether a database satisfies a contract. Tables, columns, constraints and indexes that the contract doesn't mention are passed over. A row-level security policy that it doesn't mention on a table that Prisma manages is a difference, because it can change who sees which rows ([ADR 224](../../../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)).

[^POS-72669]: **POS-72669.** `db migrate` must compare the signature with the `from`-contract of each migration before it runs the migration, stop if they differ, and write the `to`-contract into the signature after it. *Applies to:* Every migration on the path, in each contract space, on every target. A contract space without a signature counts as satisfying only the empty contract. After the last migration, it writes the signature only once the schema has been compared (POS-43362), except in the Prisma contract space. *Why:* [Migrations](../migrations.md#db-migrate-checks-the-database-before-and-after-each-operation)

Three commands sign the application's tables without running a migration. `db init` and `db update` compare the schema after their changes, and `db sign` compares it and changes only the signature.[^POS-69583] `db sign` also covers a case in which there is nothing to migrate: if only the list of [capabilities](../../glossary.md#capability) that a contract requires has changed, no table is different. It checks that the server provides them, and records the new list by its [profile hash](../../glossary.md#profile-hash).[^POS-34207]

[^POS-69583]: **POS-69583.** `db sign` must refuse if the schema does not satisfy the contract, and must never change the schema. *Applies to:* Every target, for each contract space by itself: a space that fails is not signed. Prisma's own tables are brought up to date first. *Why:* [Migrations](../migrations.md#db-update-changes-a-database-without-a-migration)
[^POS-34207]: **POS-34207.** If only the list of capabilities that a contract requires has changed, `db sign` must record the hash of the new list in the signature, without a migration and without any DDL. *Applies to:* Every SQL database, after a check that it provides the capabilities.

`db sign` never adds a data invariant.[^POS-89728] The signature lists those that a migration has provided, and `db sign` runs none.

[^POS-89728]: **POS-89728.** `db sign` must never record a data invariant. *Applies to:* Every contract space, on every target. An invariant records that a migration ran, and `db sign` runs none. It keeps those that the signature has already, and refuses the space of an extension whose `head` ref requires others.

## If a run stops halfway

| Database | What is left |
| --- | --- |
| PostgreSQL, SQLite | Nothing. The whole run is one transaction and is undone |
| MySQL, MariaDB, MongoDB | The operations that ran. The signature still names the contract from before the failed migration[^POS-72669] |

In both cases, the user removes the cause and starts the same command again. It starts at the contract in the signature, and on the second group it skips every operation whose postchecks show that it is already in place. The error says whether the database was changed, because the user can't see it from outside.

## Two runs at the same time

Two deploys that start together would plan the same path and change the same tables. So a run takes a lock where the database has one, and the other waits or fails. MongoDB has no such lock. There, a run writes the signature only if nobody else has changed it, and otherwise fails.[^POS-32592]

[^POS-32592]: **POS-32592.** Two runs that change the same database at the same time must not go unnoticed. *Applies to:* Every target. Where the database has locks, the second run waits or fails. On MongoDB, a run that finds that another one has changed the signature fails.

## Who is responsible for what

A new piece belongs to the part that already knows what it needs:

- **The planner** decides which operations are necessary. The **runner** carries out what it is given, and never adds or changes an operation.
- **The verifier** compares a schema with a contract, for `db verify` and at the end of a run.
- **The runner reports what failed, as facts. The command line writes the advice,** because only it knows which command the user gave and what they could do next ([ADR 245](../../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).[^POS-70648]
- **Reading the migration files doesn't judge them.**[^POS-35993] Each command decides what a fault means for its own task. `migration check` lists all of them, a command that changes or verifies a database refuses, and `migration list` shows what is there. If reading already failed at the first fault, `migration check` could never show the second. Only a file in a format that this release doesn't know stops every command.
- **What all databases have in common stands in one place, and never asks which database it works on.**[^POS-83604] That is the graph, the signature, the three phases and the commands. The [target](../../glossary.md#target), the code for one database, brings the operations and what runs them. So a new database adds a target and changes nothing in the common part, and somebody who knows migrations on one database knows them on the next ([ADR 198](../../../architecture%20docs/adrs/ADR%20198%20-%20Runner%20decoupled%20from%20driver%20via%20visitor%20SPIs.md), [Principles](../../principles.md)). The runner, too, depends on interfaces, and never on the driver of one database.[^POS-11150]

[^POS-70648]: **POS-70648.** The runner must report what failed as facts, and the command line must write the advice. *Applies to:* Every failure of a run, on every target.
[^POS-35993]: **POS-35993.** Faults in the migration files must be reported by the command that needs to act on them, and must not stop the files from being loaded. *Applies to:* Every command that reads migrations. `migration check` lists all faults, commands that change or verify a database refuse, and commands that only show the files show what is on disk. A file in a format version that this release does not know, or with none, stops every command.
[^POS-83604]: **POS-83604.** The common part of migrations must never branch on which database it works with, and the target must bring what is specific to it. *Applies to:* The graph, the signature, the phases of an operation and the commands on one side, and the operations and how they are run on the other.
[^POS-11150]: **POS-11150.** The runner must depend on interfaces, and never on the driver of one database. *Applies to:* Every target. The adapter of a target brings the code that runs its operations.
