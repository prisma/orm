---
type: Subject Page
title: "Planning a migration"
description: "How a difference between two contracts becomes a migration: what the planner decides by itself, what it asks, what it refuses, and what makes the result complete. For example: a new required field gets a temporary value in existing rows, and the plan reports it. How a migration is run belongs to \"Running a migration\", and which starting point a command takes by default to \"Refs\"."
x-presents: [POS-67696]
x-belongs-to: /design/subjects/migrations.md
---

# Planning a migration

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md).

`migration plan` compares two contracts and writes a migration with the operations that lead from the first schema to the second. The contracts say which tables, columns and constraints there are before and after. A person says what the contracts can't, such as that a field was renamed. **What neither of them says, the planner doesn't guess.** It asks, or it refuses. In one case it writes a temporary value, and then it reports it.

## All commands plan with the same planner

`migration plan` compares two contracts from the repository, and never connects to a database.[^POS-74183] `db init` and `db update` use the same planner, but give it the schema of the live database in place of the first contract.[^POS-96003] So there is one answer to what a change of the contract requires, whether it is written into a migration or carried out at once.

[^POS-74183]: **POS-74183.** `migration plan` and `migration check` must work from files alone, and never connect to a database. *Applies to:* Every target. *Why:* [ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md), [ADR 364](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
[^POS-96003]: **POS-96003.** `migration plan`, `db init` and `db update` must use the same planner. *Applies to:* Every target, for the application's contract space. `migration plan` gives it the schema derived from the contract at the start, and the other two the live schema.

The planner works only on what Prisma manages.[^POS-90784] A contract can also describe a table that somebody else changes, such as one that belongs to a hosting service. Its *control policy* says so, and then no plan touches it ([ADR 224](../../../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)).

[^POS-90784]: **POS-90784.** A plan must change only what the control policy of the contract says that Prisma manages. *Applies to:* Every target, in `migration plan`, `db init` and `db update`. The policy `tolerated` allows to create a missing table, enum or schema, and never to change an existing one.

## What the planner decides, asks and refuses

**It decides what follows from the contracts.** A model that keeps its name but gets another table name with `@@map` is still the same model, so its table is renamed, and nobody is asked ([ADR 324](../../../architecture%20docs/adrs/ADR%20324%20-%20The%20same%20coordinate%20is%20the%20same%20object.md)). `db update` can only recognize this if the repository has the contract that the database's signature names ([Refs](refs.md#which-commands-move-a-ref)).

**It asks before data would be lost.**[^POS-70927] If `Profile` is gone and `User` is new, the contracts can't say whether this is a rename. The user answers with a *[statement](../../glossary.md#statement-migration)*: `--rename Profile:User`, `--delete Profile`, or `--convert` for a field whose type changes.[^POS-58516] In a terminal, the command asks for what is missing. Where nobody can answer, it fails and prints the flags. A statement applies to one planning run and never becomes part of the contract, because it says what a change means, and not what the application needs from its database ([ADR 348](../../../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line,%20not%20in%20the%20contract.md)). `db update` doesn't ask if the database [permits any loss](changing-a-database.md#which-changes-a-database-allows).[^POS-53894]

[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Applies to:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. The command doesn't ask about operations that `accessWidening` covers, because the migration can be reviewed before it runs. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-58516]: **POS-58516.** If a change between two contracts could mean several things, the user must say which on the command line, and never in the contract. *Applies to:* Every contract source, on every target. *Why:* [Migrations](../migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration)
[^POS-53894]: **POS-53894.** Under the level `permitted`, `db update` runs an operation that the setting covers without a question. *Applies to:* The settings `dataLoss` and `accessWidening`, on every target. *Why:* [Changing a database](changing-a-database.md#which-changes-a-database-allows)

**It refuses what it can't do safely,** such as two fields that swap their names.[^POS-33430] On a database for which it doesn't plan a certain statement, such as `--backfill` on MySQL, it refuses, too, and the author writes the migration by hand. `migration new` creates an empty one for this.

[^POS-33430]: **POS-33430.** A change that the planner can not make safely must be refused, and never guessed. *Applies to:* Every target, for example if two names are swapped, two enum values would merge, a table is shared with a model that is not renamed, or the planner doesn't plan a statement for this database, such as `--backfill` on MySQL.

**It writes a temporary value for a new required field, and reports it.**[^POS-67696] The rows that exist already need something in the new column. If the type has a safe value, such as an empty text or `0`, the planner writes it into these rows. The value stays there until somebody changes it, so the command names it, and also the `--backfill` statement with which the author can choose a better one. New rows have to bring their own value. For a unique field or an enum, no value is safe, so the migration runs only while the table is empty. An optional field that becomes required gets no value either: the plan forbids `NULL`, and the run stops if it finds one.

[^POS-67696]: **POS-67696.** If a plan gives existing rows a temporary value, it must report the value. *Applies to:* A new required field, on every target. Where its type has no safe value, or the field is unique or an enum, there is none, and the migration runs only while the table is empty. An optional field that becomes required gets none either. In `migration plan`, `--backfill` lets the user choose the value.

An author who knows a better value asks for an operation of their own with `--backfill`. This statement, and `--convert` for a field, need a query, and a query needs a file in which the author can write it. So only `migration plan` accepts them, and `db update` refuses.

## Each operation says what it does to the data

Whoever reviews a migration wants to know first whether it can lose anything, and so does a database that forbids losses. So each operation carries a *class*:[^POS-19262]

[^POS-19262]: **POS-19262.** Each operation must carry the class that says what it does to the data: `additive`, `widening`, `destructive` or `data`. *Applies to:* Every operation on every target. `widening` changes structure without losing data, and fails if it can not keep every value. `destructive` can lose rows or values, and `data` runs what its author wrote. If the planner set the class `additive`, `widening` or `destructive`, it tells reliably whether the operation loses data.

| Class | What it does |
| --- | --- |
| `additive` | Adds structure, and leaves the existing structure and data as they are |
| `widening` | Changes structure without losing data. If it can't keep every value, it fails |
| `destructive` | Can lose rows or values |
| `data` | Runs what its author wrote, which may lose data by design |

The name `widening` misleads in one case: an operation that forbids `NULL` has this class as well, although it narrows what the column takes. What counts is that it fails at the first `NULL` instead of losing something.

The planner sets the class, because it knows both contracts. If an author writes an operation as raw SQL, they set the class themselves, and Prisma ORM can't check whether it is right. So if the planner set the class `additive`, `widening` or `destructive`, it tells reliably whether the operation loses data. The other classes don't: what a `data` operation or raw SQL does isn't read, and it counts as a loss only if its class is `destructive`.[^POS-38796] For the loss of data, the [data protection policy](changing-a-database.md#which-changes-a-database-allows) of a database goes by the class.

[^POS-38796]: **POS-38796.** An operation loses data if its class is `destructive`, such as one that drops a table or column or changes a column's type in a way that loses values. *Applies to:* Every operation of a plan or a recorded migration, on every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

## Every migration on disk can be checked

A migration is a folder with three files:

- **`migration.ts`** is where the author reads and changes the operations.
- **`ops.json`** contains the operations that run.
- **`migration.json`** names the `from`-contract and the `to`-contract. It also names the data invariants that the migration provides, and carries the [migration hash](../../glossary.md#migration-hash).

**Every migration has its migration hash from the moment when a command writes it,** so every tool can check what it finds.[^POS-48458] The hash covers the operations, the storage hashes of both contracts, the date and the data invariants.

[^POS-48458]: **POS-48458.** Every migration on disk must carry the hash of its content, so there is no draft of a migration. *Applies to:* Every migration that a command writes. The hash covers the operations, the storage hashes of both contracts, the data invariants that the migration provides, and its date. If a placeholder is not filled yet, `ops.json` is an empty list, and `db migrate` refuses the migration. *Why:* [Running a migration](running.md#before-the-first-operation)

If a query is still missing, `migration.ts` has a placeholder in its place, and `ops.json` is an empty list. `db migrate` refuses such a migration, because running it would do nothing while the author believes that it did ([ADR 200](../../../architecture%20docs/adrs/ADR%20200%20-%20Placeholder%20utility%20for%20scaffolded%20migration%20slots.md)). When the author has written the query and runs `migration.ts`, both JSON files are written again.

It is another matter if two contracts differ and the planner finds nothing to do. Then it writes a migration without operations, and says so.

**The operations and `migration.ts` come from one plan.**[^POS-83248] Otherwise the file that people read could differ from the start from the one that runs ([ADR 194](../../../architecture%20docs/adrs/ADR%20194%20-%20Plans%20carry%20their%20own%20authoring%20surface.md)).

[^POS-83248]: **POS-83248.** The operations and the `migration.ts` that `migration plan` writes must come from one and the same plan. *Applies to:* Every target.

**What a migration is depends only on `ops.json` and `migration.json`.**[^POS-62402] The repository also keeps the contracts themselves, one for each storage hash, in the *snapshot store*, `migrations/snapshots/`. The planner starts from them, and the queries in `migration.ts` get their types from them, so they still compile when the project's contract has moved on ([ADR 240](../../../architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)). But a lost snapshot doesn't change what a migration does. Nor does a change of the contract that the database never sees, such as the name of a relation, because it leaves the storage hash as it is ([ADR 199](../../../architecture%20docs/adrs/ADR%20199%20-%20Storage-only%20migration%20identity.md)).

[^POS-62402]: **POS-62402.** A migration must be defined by `migration.json` and `ops.json` alone, and never by the snapshots of its contracts. *Applies to:* The identity of a migration and its run, on every target. A run also needs the contract to which it goes, which can stand in the snapshot store.

## For which databases a migration can be planned

**A new migration is planned for databases that satisfy a contract in the [migration graph](../migrations.md), or the empty contract.**[^POS-81724] The graph contains each contract that a database satisfies before or after a migration on disk. No migration makes a database satisfy any other contract, so a migration for it could never run on a database that is changed only by migrations. The commands refuse to plan one, and print how to get back to a contract in the graph ([ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)).

[^POS-81724]: **POS-81724.** A migration must start at a contract that is in the migration graph, or at the empty contract, and a command that would write another one must refuse. *Applies to:* The application's contract space, in `migration plan` and `migration new`, whether the start comes from `--from`, the `db` ref or the ref after `--advance`. In the graph is each contract at which a migration on disk starts or ends, also if later migrations lead on from it. The only exception is `migration plan` on an empty graph, if the start comes from a ref. *Why:* [ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)

In a new project, the graph is still empty, but the development database often has tables already, from `db update`. The [`db` ref](refs.md) records its contract. So the first `migration plan` writes two migrations: one from the empty contract to the one in the ref, and one from there to the new contract.[^POS-44908] The first of these is often called a baseline, but no command or file format treats it differently from any other migration.[^POS-40103]

[^POS-44908]: **POS-44908.** If the migration graph is empty and the start is a contract with a snapshot, `migration plan` must first write a migration from the empty contract to this start, and then, if the target is another contract, one from there to the target. *Applies to:* The application's contract space, if the start comes from a ref, such as `db`. `migration new` refuses instead. *Why:* [ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)
[^POS-40103]: **POS-40103.** A migration from the empty contract is an ordinary migration, and no command or file format may treat it as a kind of its own. *Applies to:* Every migration that is called a baseline. *Why:* [The commands for migrations](commands.md#git-is-the-model)

Beyond that, a graph may have any shape: forks, cycles, several ends.[^POS-92386] If an earlier migration was deleted, `migration check` reports it, but commands go on finding paths. No contract in the graph is privileged, because each database needs only a path from its own contract to the target, by way of the data invariants that the target requires ([ADR 039](../../../architecture%20docs/adrs/ADR%20039%20-%20Migration%20graph%20path%20resolution%20%26%20integrity.md)).

[^POS-92386]: **POS-92386.** No contract in the migration graph is privileged and no path is the canonical history, so a command must be able to work on a graph of any shape. *Applies to:* Every command that finds a path. A graph may have forks, cycles, several ends, no root or several, and contracts whose migration was deleted. An environment can start at any contract in the graph. `migration check` reports a migration whose start no migration reaches, except the empty contract.

## Keeping the graph small

When the graph grows or gets old, Prisma is meant to suggest *squashing*: one new migration with the same result as a whole range of them.[^POS-29917] New databases take this one path instead of every change of the last years. A database that has had some of them already goes on with the original migrations, which are kept, because only they are for the contract that it satisfies. It is a suggestion, and a team can change its limits or turn it off ([ADR 102](../../../architecture%20docs/adrs/ADR%20102%20-%20Squash-first%20policy%20%26%20squash%20advisor.md)).

[^POS-29917]: **POS-29917.** Prisma is meant to suggest squashing when the migration graph grows or gets old: one new migration with the same result as a range of them. *Applies to:* Every project. It is only a suggestion, and a team can tune it or turn it off. New environments take the squashed migration, and a database that is already on the way continues along the originals, which are kept.
