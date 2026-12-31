---
type: Subject Page
title: "Planning a migration"
description: "How a difference between two contracts becomes a migration: what the planner decides by itself, what it asks, what it refuses, and what makes the result complete. For example: a new required field gets a temporary value in existing rows, and the plan reports it. How a migration is run belongs to \"Running a migration\", and which starting point a command takes by default to \"Refs\"."
x-presents: [POS-67696]
x-belongs-to: /design/subjects/migrations.md
---

# Planning a migration

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

`migration plan` compares two contracts and writes a migration with the operations after which a database that satisfies the first contract satisfies the second. The contracts say which tables, columns and constraints there are before and after. A person says what the contracts can't, such as that a field was renamed. **What neither of them says, the planner doesn't guess.** It asks, or it refuses. In one case it writes a temporary value, and then it reports it. In another, which only `db update` on MongoDB can meet, it leaves the stored documents as they are.

## All commands plan with the same planner

`migration plan` compares two contracts from the repository, and never connects to a database.[^POS-74183] `db init` and `db update` use the same planner, but give it the schema of the live database in place of the first contract.[^POS-96003] So a change of the contract is planned by the same rules, whether it is written into a migration or carried out at once. Where the two differ, this page says so.

[^POS-74183]: **POS-74183.** `migration plan` and `migration check` must work from files alone, and never connect to a database. *Applies to:* Every target. *Why:* [ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md), [ADR 364](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
[^POS-96003]: **POS-96003.** `migration plan`, `db init` and `db update` must use the same planner. *Applies to:* Every target, for the application's contract space. `migration plan` gives it the schema derived from the contract at the start, and the other two the live schema.

The planner works only on what Prisma manages.[^POS-90784] A contract can also describe a table that somebody else changes, such as one that belongs to a hosting service. Its *control policy* says so, and then no plan touches it ([ADR 224](../../../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)).

[^POS-90784]: **POS-90784.** A plan must change only what the control policy of the contract says that Prisma manages. *Applies to:* Every target, in `migration plan`, `db init` and `db update`. The policy `tolerated` allows to create a missing table, enum or schema, and never to change an existing one.

## What the planner decides, asks and refuses

**It decides what follows from the contracts.** A model that keeps its name but gets another table name with `@@map` is still the same model, so its table is renamed, and nobody is asked, if a rename is possible, as described below[^POS-12000] ([ADR 324](../../../architecture%20docs/adrs/ADR%20324%20-%20The%20same%20coordinate%20is%20the%20same%20object.md)). `db update` can only recognize this if the repository has the contract that the database's signature names ([Refs](refs.md#which-commands-move-a-ref)).

[^POS-12000]: **POS-12000.** A model, field or enum value that keeps its name in the contract source must be treated as the same one, also if its name or value in the database is another now. *Applies to:* Storage that Prisma manages, in `migration plan`, and in `db update` if the repository has the contract that the signature names. The table, column or value is renamed or replaced without a question, unless something else shares the storage and isn't renamed, or the planner can't do it safely (POS-33430). A model that moves to another namespace is another model. The planner for MySQL and MariaDB plans no rename, but a drop and a create, about which the command asks.

**It asks before data would be lost.**[^POS-70927] If `Profile` is gone and `User` is new, the contracts can't say whether this is a rename. The user answers with a *[statement](../../glossary.md#statement-migration)*: `--rename Profile:User`, `--delete Profile`, or `--convert` for a field whose type changes.[^POS-58516] In a terminal, the command asks for what is missing. Where nobody can answer, it fails and prints the flags. A statement applies to one planning run and never becomes part of the contract, because it says what a change means, and not what the application needs from its database ([ADR 348](../../../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line,%20not%20in%20the%20contract.md)). `db update` doesn't ask if the database [permits any loss](changing-a-database.md#which-changes-a-database-allows).[^POS-53894]

[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Applies to:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. The command doesn't ask about operations that `accessWidening` covers, because the migration can be reviewed before it runs. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-58516]: **POS-58516.** If a change between two contracts could mean several things, the user must say which on the command line, and never in the contract. *Applies to:* Every contract source, on every target. *Why:* [Migrations](../migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration)
[^POS-53894]: **POS-53894.** Under the level `permitted`, `db update` runs an operation that the setting covers without a question. *Applies to:* The settings `dataLoss` and `accessWidening`, on every target. *Why:* [Changing a database](changing-a-database.md#which-changes-a-database-allows)

Not every statement reaches the planner. It gets those that change what has to be done: `--rename`, `--convert` and `--backfill`. `--delete`, and `--allow` in `db update`, only give consent, so the planner never sees them.[^POS-86943] The command compares each consent with the finished plan: with what it would lose, and with whose access it would change. If a consent fits nothing there, the command fails before it writes or changes anything,[^POS-47219] so nobody consents to something that isn't in the plan.

[^POS-86943]: **POS-86943.** The planner must never get a consent, but only the statements that say what a change means. *Applies to:* `--rename`, `--convert` and `--backfill` reach it, on every target. `--delete` and `--allow` are compared with the finished plan by the command.
[^POS-47219]: **POS-47219.** A consent that fits nothing in the plan must make the command fail before it writes or changes anything. *Applies to:* `--delete` in `migration plan` and `db update`, and `--allow` in `db update`, on every target.

**It refuses what it can't do safely,** such as two fields that swap their names.[^POS-33430] On a database for which it doesn't plan a certain statement, such as `--backfill` on MySQL, it refuses, too, and the author writes the migration by hand. `migration new` creates an empty one for this.

[^POS-33430]: **POS-33430.** A change that the planner can not make safely must be refused, and never guessed. *Applies to:* Every target, for example if two names are swapped, two enum values would merge, a table is shared with a model that is not renamed, or the planner doesn't plan a statement for this database, such as `--backfill` on MySQL. On MongoDB, if the repository doesn't have the contract that the signature names and `db update` can't tell which stored documents a change concerns, it leaves them alone. If the new contract has a validator for the collection, a check of the stored documents then decides.

On MongoDB, the planner also refuses a plan in which one operation writes what another one reads.[^POS-85822] MongoDB runs the operations one by one and without a transaction, and nothing records which of them have run. So a run that stops is repeated, and an operation could then also change what another one has written. The author makes two changes of the contract instead, each with a migration of its own.

[^POS-85822]: **POS-85822.** On MongoDB, the planner must refuse a plan in which one operation writes what another one reads. *Applies to:* MongoDB, in `migration plan` and `db update`, because a run that stopped halfway is repeated without a transaction. The author makes two changes of the contract instead, and brings the first to the database before the second.

**On MongoDB, `db update` leaves stored documents alone if it can't tell which of them a change concerns. If the new contract has a validator for the collection, a check then decides.** This happens if the repository doesn't have the contract that the signature names. Suppose that `Post` and `Page` share a collection, and the type of `Post.views` changes. Nothing in a document says whether it is a post, so a conversion could also change a page. The plan therefore converts nothing, and changes only the collection's *validator*, the rule by which MongoDB accepts or rejects a document. Before that, the run looks for a stored document that the new validator rejects. If there is one, it stops, and the old validator stays. This is no guess, because the plan claims nothing about the documents. A refusal would also stop a change that every document fits already. If the new contract has no validator for the collection, there is nothing to check, and the change applies without touching the documents ([ADR 324](../../../architecture%20docs/adrs/ADR%20324%20-%20The%20same%20coordinate%20is%20the%20same%20object.md)).[^POS-33430]

**A table or column is renamed under two conditions.** Everything that is stored in it has to move:[^POS-13349] if two models share a table, a rename for one would take the rows of the other along. And Prisma has to manage the table under the old contract and under the new one.[^POS-29401] Otherwise, and always on MySQL and MariaDB, for which the planner plans no renames yet, a `--rename` is refused, and a changed `@@map` is planned as a drop and a create, with a question about the data.

[^POS-13349]: **POS-13349.** A table, column or collection may be renamed only if everything that is stored in it moves. *Applies to:* Every plan, on every target. If two models share a table, a rename for one of them would take the rows of the other along. A model that the new contract removes doesn't prevent it.
[^POS-29401]: **POS-29401.** A table may be renamed only if Prisma manages it under both contracts. *Applies to:* Every plan, on every target. Its control policy is `managed` in the old contract and in the new one.

**It writes a temporary value for a new required field, and reports it.**[^POS-67696] The rows that exist already need something in the new column. If the type has a safe value, such as an empty text or `0`, the planner writes it into these rows. The value stays there until somebody changes it, so the command names it, and also the `--backfill` statement with which the author can choose a better one. The command never advises a default in the contract instead:[^POS-14834] one value for all rows would break a unique field, and a default doesn't fill rows that hold `NULL`. New rows have to bring their own value. For a unique field or an enum, no value is safe, so the migration runs only while the table is empty. An optional field that becomes required gets no value either: the plan forbids `NULL`, and the run stops if it finds one.

[^POS-67696]: **POS-67696.** If a plan gives existing rows a temporary value, it must report the value. *Applies to:* A new required field of a model, on every target. Where its type has no safe value, or the field is unique or an enum, there is none, and the migration runs only while the table is empty. An optional field of a model that becomes required gets none either. In `migration plan`, `--backfill` lets the user choose the value. For a field of a value object, POS-94698 says when it gets one.
[^POS-14834]: **POS-14834.** Advice on a required field without a value for existing rows must not offer a default in the contract. *Applies to:* Every target, in every command that gives this advice. One value for all rows would break a unique field or a key, and a default doesn't fill rows that hold `NULL`.

On PostgreSQL and SQLite, a required field of a value object is another matter, whether it is new or was optional before: `migration plan` writes no temporary value. It refuses, and names the `--backfill` statement that the author needs.[^POS-94698] `db update` can't take this statement, so it writes a temporary value if the type has one, and refuses otherwise. On MongoDB, both commands treat such a field like any other.

[^POS-94698]: **POS-94698.** For a required field of a value object, `migration plan` must refuse to plan without `--backfill`, and name the statement. *Applies to:* PostgreSQL and SQLite, for a field that is new or was optional before. `db update` can't take the statement, so it writes a temporary value if the type has one, and refuses otherwise. On MongoDB, both commands write and report a temporary value for a new field, and none if its type has none or if the field was optional before.

An author who doesn't want the temporary value asks for an operation of their own with `--backfill`. This statement, and `--convert` for a field, need a query or a value, and that needs a file in which the author can write it. So only `migration plan` accepts them, and `db update` refuses.[^POS-70363] Only where one of these two statements asks for it does the planner leave a place for a query or a value open.[^POS-22176] Every other operation that it writes is complete.

[^POS-70363]: **POS-70363.** `--backfill`, and `--convert` for a field, may be accepted only by `migration plan`. *Applies to:* Every target that plans them. `db update` refuses both, because they need a query in a file. It accepts `--convert` for a variant.
[^POS-22176]: **POS-22176.** The planner may leave a placeholder only where `--backfill`, or `--convert` for a field, asks for a query or a value. *Applies to:* Every target. Every other operation that it writes is complete.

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

The planner sets the class, because it knows both contracts. If an author writes an operation as raw SQL, they set the class themselves, and Prisma ORM can't check whether it is right. So if the planner set the class `additive`, `widening` or `destructive`, it tells reliably whether the operation loses data. The class `data` doesn't tell this, and neither does a class that an author has set, because Prisma ORM doesn't read what a data change or raw SQL does. Such an operation counts as a loss only if its author has given it the class `destructive`.[^POS-38796] For the loss of data, the [data protection policy](changing-a-database.md#which-changes-a-database-allows) of a database goes by the class.

[^POS-38796]: **POS-38796.** An operation loses data if its class is `destructive`, such as one that drops a table or column or changes a column's type in a way that loses values. *Applies to:* Every operation of a plan or a recorded migration, on every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

## Every migration on disk can be checked

A migration is a folder with three files:

- **`migration.ts`** is where the author reads and changes the operations. It has the same form for every database: a class whose operations are written in TypeScript ([ADR 193](../../../architecture%20docs/adrs/ADR%20193%20-%20Class-flow%20as%20the%20canonical%20migration%20authoring%20strategy.md)).[^POS-47372]
- **`ops.json`** contains the operations that run.
- **`migration.json`** names the `from`-contract and the `to`-contract. It also names the data invariants that the migration provides, and carries the [migration hash](../../glossary.md#migration-hash).

[^POS-47372]: **POS-47372.** `migration.ts` must have the same form for every database: a class whose operations are written in TypeScript. *Applies to:* Every migration that a command writes, on every target.

**Every migration has its migration hash from the moment when a command writes it,** so every tool can check what it finds.[^POS-48458] The hash covers the operations, the storage hashes of both contracts, the date and the data invariants. The data invariants are part of it because they decide which refs the migration can satisfy. They belong to what it does, and aren't a remark about it.

[^POS-48458]: **POS-48458.** Every migration on disk must carry the hash of its content, so there is no draft of a migration. *Applies to:* Every migration that a command writes. The hash covers the operations, the storage hashes of both contracts, its date, and the data invariants that it provides, because these decide which refs it can satisfy. If a placeholder is not filled yet, `ops.json` is an empty list, and `db migrate` refuses the migration. *Why:* [Running a migration](running.md#before-the-first-operation)

**What no check of the files can prove is that a migration really produces the schema that its `to`-contract describes.**[^POS-47966] For this, somebody would have to run it in a database, and Prisma ORM uses no shadow database. `migration check` sees only the files: whether each migration is intact, and whether its contracts fit those of its neighbours in the graph. Whether the schema is right is found when the migration runs, by the comparison at the end of `db migrate`, and by `db verify`.

[^POS-47966]: **POS-47966.** No check of the files may be presented as proof that a migration produces the schema of its `to`-contract. *Applies to:* `migration check`, which compares hashes, on every target. The comparison at the end of `db migrate`, and `db verify`, find out whether the schema is right.

If a query is still missing, `migration.ts` has a placeholder in its place, and `ops.json` is an empty list. If the author runs the file too early, it fails and names the place that is still open,[^POS-87563] instead of writing operations that make no sense. As long as the query is missing, `db migrate` refuses the migration, because it would do nothing while the author believes that it did ([ADR 200](../../../architecture%20docs/adrs/ADR%20200%20-%20Placeholder%20utility%20for%20scaffolded%20migration%20slots.md)). When the author has written the query and runs `migration.ts`, both JSON files are written again.

[^POS-87563]: **POS-87563.** `migration.ts` must fail when it is run with a placeholder, and name the place that is still open. *Applies to:* Every placeholder, on every target. Operations that make no sense are never written.

It is another matter if two contracts differ and the planner finds nothing to do. Then it writes a migration without operations, and says so.[^POS-20981] Only a plan without an earlier contract is refused if it has no operations, because it would create nothing.

[^POS-20981]: **POS-20981.** If two contracts differ and the planner finds nothing to do, `migration plan` must write a migration without operations, and say so. *Applies to:* Every target, for contracts with different storage hashes. A plan without an earlier contract is refused instead if it would have no operations.

**The operations and `migration.ts` come from one plan.**[^POS-83248] Otherwise the file that people read could differ from the start from the one that runs ([ADR 194](../../../architecture%20docs/adrs/ADR%20194%20-%20Plans%20carry%20their%20own%20authoring%20surface.md)).

[^POS-83248]: **POS-83248.** The operations and the `migration.ts` that `migration plan` writes must come from one and the same plan. *Applies to:* Every target.

**What a migration is depends only on `ops.json` and `migration.json`.**[^POS-62402]

[^POS-62402]: **POS-62402.** A migration must be defined by `migration.json` and `ops.json` alone, and never by the snapshots of its contracts. *Applies to:* The identity of a migration and its run, on every target. A run reads snapshots only for the contract that a ref in `--to` names, for the newest contract of each extension, and to store contracts in the database.

The repository also keeps the contracts themselves, one for each storage hash, in the *snapshot store*, `migrations/snapshots/`. The planner starts from them, and the queries in `migration.ts` get their types from them, so they still compile when the project's contract has moved on ([ADR 240](../../../architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)). The types of each contract are generated from its own snapshot,[^POS-39800] so the two always fit. But the snapshots are there for the author, and are no part of a migration: `db migrate` takes the operations and the names of both contracts from `ops.json` and `migration.json` alone. A lost snapshot doesn't change what a migration is or does. Nor does a change of the contract that the database never sees, such as the name of a relation, because it leaves the storage hash as it is ([ADR 199](../../../architecture%20docs/adrs/ADR%20199%20-%20Storage-only%20migration%20identity.md)).

[^POS-39800]: **POS-39800.** The types in a snapshot must be generated from the contract in the same snapshot. *Applies to:* `contract.d.ts` in the snapshot store, in every contract space. It is never copied from the one that `contract emit` has written.

A run does read snapshots for three other purposes: for the contract that a ref in `--to` names, for the newest contract of an extension, and to [store contracts in the database](running.md#what-the-database-keeps-of-past-migrations).

**A comment in SQL that an author writes by hand can't swallow the statement around it.**[^POS-74967] Prisma ORM doesn't parse such SQL. So where it stands inside a larger statement, it is set apart, so that a comment at its end reaches no further. Where it converts or copies the values of a column, it has to be a single expression, which is checked when `migration.ts` runs.

[^POS-74967]: **POS-74967.** A comment in SQL that an author writes by hand must not be able to swallow the statement around it. *Applies to:* SQL that stands inside a larger statement, on every SQL target. It is set apart, so that a comment at its end reaches no further. Where it converts or copies the values of a column, it must be a single expression, which is checked when `migration.ts` runs.

Prisma ORM never writes the values in a query for data into the SQL.[^POS-53346] They stand beside the SQL in `ops.json`, and reach the driver separately, as parameters.

[^POS-53346]: **POS-53346.** The values in a query for data must stand beside the SQL in `ops.json` and reach the driver separately, as parameters. *Applies to:* Every SQL target. Prisma ORM never writes them into the SQL. How the driver gets them to the database is its own affair.

## For which databases a migration can be planned

**A new migration is planned for databases that satisfy a contract in the [migration graph](../migrations.md), or the empty contract.**[^POS-81724] The graph contains each contract that a database satisfies before or after a migration on disk. No migration makes a database satisfy any other contract, so a migration for it could never run on a database that is changed only by migrations. The commands refuse to plan one, and print how to get back to a contract in the graph ([ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)).

[^POS-81724]: **POS-81724.** A migration must start at a contract that is in the migration graph, or at the empty contract, and a command that would write another one must refuse. *Applies to:* The application's contract space, in `migration plan` and `migration new`, whether the start comes from `--from`, the `db` ref or the ref after `--advance-ref`. In the graph is each contract at which a migration on disk starts or ends, also if later migrations lead on from it. The only exception is `migration plan` on an empty graph, if the start comes from a ref. *Why:* [ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)

In a new project, the graph is still empty, but the development database often has tables already, from `db update`. The [`db` ref](refs.md) records its contract. So the first `migration plan` writes two migrations: one from the empty contract to the one in the ref, and one from there to the new contract.[^POS-44908] The first of these is often called a baseline, but no command or file format treats it differently from any other migration.[^POS-40103]

[^POS-44908]: **POS-44908.** If the migration graph is empty and the start is a contract with a snapshot, `migration plan` must first write a migration from the empty contract to this start, and then, if the target is another contract, one from there to the target. *Applies to:* The application's contract space, if the start comes from a ref, such as `db`. `migration new` refuses instead. *Why:* [ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)
[^POS-40103]: **POS-40103.** A migration from the empty contract is an ordinary migration, and no command or file format may treat it as a kind of its own. *Applies to:* Every migration that is called a baseline. *Why:* [The commands for migrations](commands.md#git-is-the-model)

Beyond that, a graph may have any shape: forks, cycles, several ends.[^POS-92386] If an earlier migration was deleted, `migration check` reports it, but commands go on finding paths. No contract in the graph is privileged, because each database needs only a path from its own contract to the target, by way of the data invariants that the target requires ([ADR 039](../../../architecture%20docs/adrs/ADR%20039%20-%20Migration%20graph%20path%20resolution%20%26%20integrity.md)).

[^POS-92386]: **POS-92386.** No contract in the migration graph is privileged and no path is the canonical history, so a command must be able to work on a graph of any shape. *Applies to:* Every command that finds a path. A graph may have forks, cycles, several ends, no root or several, and contracts whose migration was deleted. An environment can start at any contract in the graph. `migration check` reports a migration whose start no migration reaches, except the empty contract.

Because no contract in the graph is privileged, **a command doesn't choose a start or a target by the shape of the graph.**[^POS-28539] Both come from a ref, from `contract.json`, from the signature of the database, or from a flag. There are two exceptions. Without a `db` ref and without `--from`, the first plan of a project starts at the empty contract, because there are no migrations yet. And if a command advises a plan to the present contract, it reads the graph, so that the new migration continues the existing ones and doesn't fork the graph. It starts where the migrations that continue from the database's contract end. If they have several ends, the advice names them and leaves the choice to the user.[^POS-66735] If the database's contract isn't in the graph, the plan starts at an end of the graph.

[^POS-28539]: **POS-28539.** A command must take its start and its target from a ref, `contract.json`, the signature or a flag, and never choose them by the shape of the graph. *Applies to:* Every command of the subject Migrations. There are two exceptions: without a ref and without `--from`, the first plan of a project starts at the empty contract, and advice for a plan to the present contract starts where the migrations end that continue from the contract of the database, or, if this contract isn't in the graph, at an end of the graph.
[^POS-66735]: **POS-66735.** If the migrations that continue from the contract of a database have several ends, advice for a new plan must name them and leave the choice to the user. *Applies to:* Advice to plan a migration to the present contract, on every target.

A database without a signature may be empty, or have tables that nobody has signed yet. Prisma ORM can't know which. So in a project without migrations, it offers a plan from the empty contract as one possibility, beside `db sign`, and not as the command to run.[^POS-59788]

[^POS-59788]: **POS-59788.** For a database without a signature, a plan from the empty contract may be offered only as one possibility, and never as the command to run. *Applies to:* Advice in a project without migrations, on every target. The database may have tables that nobody has signed yet.

## Keeping the graph small

When the graph grows or gets old, Prisma is meant to suggest *squashing*: one new migration with the same result as a whole range of them.[^POS-29917] New databases take this one path instead of every change of the last years. A database that has had some of them already goes on with the original migrations, which are kept, because only they are for the contract that it satisfies. It is a suggestion, and a team can change its limits or turn it off ([ADR 102](../../../architecture%20docs/adrs/ADR%20102%20-%20Squash-first%20policy%20%26%20squash%20advisor.md)).

[^POS-29917]: **POS-29917.** Prisma is meant to suggest squashing when the migration graph grows or gets old: one new migration with the same result as a range of them. *Applies to:* Every project. It is only a suggestion, and a team can tune it or turn it off. New environments take the squashed migration, and a database that is already on the way continues along the originals, which are kept.
