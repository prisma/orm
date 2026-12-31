---
type: Subject Page
title: "The commands for migrations"
description: "How the commands that plan, run and check migrations are divided and named, so that people and agents can tell what a command does before they run it. For example: no command writes a migration and runs it in one step. What a single command does stands in \"Changing a database\", \"Refs\" and the pages on planning and running, and what all commands have in common in \"Command line\"."
x-presents: [POS-92159]
x-belongs-to: /design/subjects/migrations.md
---

# The commands for migrations

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

Prisma ORM has separate commands for writing migrations, running them and checking them. **Each command has to show, before it is run, what it acts on and what it changes.** The commands are written for software agents first and for developers second, and an agent chooses a command by its name and its help. After these come database administrators who review migrations, operators of deploys, and authors of extensions. What developers see may be a selection with simpler labels, but never a second vocabulary.[^POS-60925] The words of a command are technical and exact, and a program can check its result ([Command line](../command-line.md)).[^POS-79843]

[^POS-60925]: **POS-60925.** What developers see of the vocabulary of the commands must be a selection of it with simpler labels, and never a second vocabulary. *Applies to:* Every command of the subject Migrations, in output, help and documentation.
[^POS-79843]: **POS-79843.** The commands and their messages are written for software agents first and for developers second, so their words must be technical and exact, and their results checkable by a program. *Applies to:* Every command of the subject Migrations.

## Two words, one for the files and one for the act

`migration` is always a noun and means the files in the repository. `migrate` is always a verb and means changing a live database along the migration graph.[^POS-39113] So `migration plan` writes a migration, and `db migrate` runs it. A migration is run, or executed, and not "applied".[^POS-33713]

[^POS-39113]: **POS-39113.** The word `migration` must be used only as a noun, for the files, and `migrate` only as a verb, for changing a database along the migration graph. *Applies to:* Command names, messages and documentation.
[^POS-33713]: **POS-33713.** Text for users must say that a migration is run or executed, and never that it is applied. *Applies to:* Output, messages, help and documentation.

## Words with one meaning only

A database has a *state*: its schema, its data, its signature and everything else in it. A contract in the migration graph is no state, because it says only what the application needs.[^POS-58173]

[^POS-58173]: **POS-58173.** A migration must be a transition from one contract to another, and the nodes of the migration graph are contracts, never states of a database. *Applies to:* Every migration on every target. The `from`-contract and the `to`-contract of a migration that changes only data are the same. A database has a state, and its signature records which contract this state claims to satisfy. *Why:* [Migrations](../migrations.md#db-migrate-runs-the-migrations-that-a-database-still-needs)

A contract is no *schema* either. The schema is what a live database actually has.[^POS-16016] A contract declares what the schema has to look like, and only when operations run in a database do they produce it. On the pages, "the schema that a contract describes" is short for this. A PostgreSQL schema, which groups tables, is always called so in full, and so is a *Prisma schema*, a text in the Prisma Schema Language.

[^POS-16016]: **POS-16016.** The word "schema" must mean what a live database actually has, and never a contract. *Applies to:* Commands, messages and documentation. "The schema that a contract describes" is short for what a database gets from it. PostgreSQL's schemas are always called so. A *Prisma schema*, a text in the Prisma Schema Language, is always called so in full, and is a source of a contract.

The operations of a migration are called *ops* on the command line,[^POS-61163] like the file `ops.json`, because "operation" alone also stands for queries. These pages write "operation", because they are about no others. Only where the migration graph is meant is a migration called a *migration edge*, and never just an "edge".[^POS-38991] "Routing", for finding a path through the graph, and "routing-visible", for a change of data that has an id, stand only in the code, and users don't meet these words.[^POS-96259]

[^POS-61163]: **POS-61163.** On the command line, the operations of a migration must be called "ops". *Applies to:* Output, help and options. "Operation class" stays. These pages write "operation", because they are about no others.
[^POS-38991]: **POS-38991.** Only where the migration graph is meant may a migration be called a "migration edge", and never just an "edge". *Applies to:* Commands, messages and documentation. The page "Migrations" may introduce the graph with migrations as its edges.
[^POS-96259]: **POS-96259.** The words "routing" and "routing-visible" must not appear in anything that users read. *Applies to:* Commands, messages and documentation for users. It may stand in the code.

What `db update` does isn't called a migration, because it works out the difference to a contract and applies it, without the graph and without writing a file. It is for databases where nobody needs to review a change before it runs ([Changing a database](changing-a-database.md#the-two-strategies)).

## The first word names the subject

| First word | What the command is about | Examples |
| --- | --- | --- |
| `db` | A live database | `db migrate`, `db update`, `db init`, `db sign`, `db verify` |
| `migration` | Migrations, their graph and refs | `migration plan`, `migration check`, `migration status`, `migration ref set` |
| `contract` | Contracts | `contract emit` |

The subject is what a command reports on, and not what it connects to.[^POS-28142] `migration status` and `migration log` read a database, but they answer questions about migrations: which are still to run, and which have run?

[^POS-28142]: **POS-28142.** A command stands in the namespace of what it acts on or reports on: `db` for a live database, `migration` for migrations, their graph and refs, `contract` for contracts. *Applies to:* Every command that acts or reports on one of these. `migration status` and `migration log` read a database, but report on migrations.

## A command works on the repository or changes a database, not both

| | Changes something | Only reads |
| --- | --- | --- |
| **A database** | `db migrate`, `db update`, `db init`, `db sign` | `db verify`, `migration status`, `migration log`, `db migrate --dry-run` |
| **The repository** | `migration plan`, `migration new`, `contract emit`, `contract infer`, `migration ref set` | `migration check`, `migration list`, `migration graph`, `migration show` |

People and agents have to be able to tell from the verb whether a command changes something, and whether it touches a live database. `migrate`, `update` and `verify` are used for a live database, `plan` and `check` for the files in the repository. Of these, `migrate`, `update` and `plan` change something, and `verify` and `check` only read. The first word isn't enough for this: `migration status` begins like `migration plan`, but reads a database. The help has to say both things, too, and `--dry-run` shows what a command would change in a database.[^POS-80949]

[^POS-80949]: **POS-80949.** The verb and the help of a command must make clear whether it changes anything, and whether it touches a live database. *Applies to:* Every command of the subject Migrations.

A command that changed the repository and a database would leave two things to repair when it fails, and nobody could review the files before they take effect. The one thing that a command which changes or signs a database may write into the repository is a record of it: a ref that names the contract, with the contract's snapshot.[^POS-13582] `migration plan` never connects, and couldn't know otherwise which contract the database satisfies ([Refs](refs.md#which-commands-move-a-ref)). `contract infer` reads a database in order to write a file, but changes only the file.

[^POS-13582]: **POS-13582.** A command must either work on the files of the repository or change a database, and not both. *Applies to:* Every command. A command that changes or signs a database may write a record of it into the repository: a ref and the snapshot of its contract, and `db sign` one of these for each contract space that it signs. `contract infer` reads a database and writes a file, but changes no database.

## One step, one command

**To write a migration and to run it are two commands,** because the review belongs between them.[^POS-92159] Prisma 7's `migrate dev` did both. Here, no command does.

[^POS-92159]: **POS-92159.** No command may plan a migration and run it in one step, as `migrate dev` does in Prisma 7. *Applies to:* Every command of Prisma 8. `migration plan` and `migration new` write a migration, and `db migrate` runs it. *Why:* [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run)

**A contract is emitted, and a migration is planned and then compiled.**[^POS-76994] The words differ because the author's part differs. A contract is the user's own declaration, and `contract emit` turns it into `contract.json` in one step. For a migration, Prisma ORM writes the program, `migration.ts`. The user refines it, and running it compiles it into `ops.json`. One word for both would hide who has written the source.

[^POS-76994]: **POS-76994.** A contract must be said to be emitted, and a migration to be planned and then compiled. *Applies to:* Commands, messages and documentation, because the user writes a contract, and Prisma ORM the first version of `migration.ts`.

**A check is a command that somebody asks for.** `db verify` says whether a live database satisfies its contract, and `migration check` whether the files are intact. They have different names, so that nobody has to ask which kind of verification is meant.[^POS-20073] What `db migrate` checks in order to run safely, such as the schema at the end, is part of the run. Beyond that, no command checks for drift or for faults in the files as a hidden side effect.[^POS-70796]

[^POS-20073]: **POS-20073.** Each kind of verification must have a command name of its own. *Applies to:* `db verify` for a live database, and `migration check` for the files.
[^POS-70796]: **POS-70796.** A check for drift or for faults in the migration files must be a command of its own that the user asks for by name, and never a hidden side effect of another command. *Applies to:* `db verify` and `migration check`. What `db migrate` checks to run safely, such as the hashes of the migrations, the signature and the schema at the end, is part of the run.

**Prisma ORM has no service that tries a migration out before the deploy.**[^POS-43763] A target or an extension can offer one. Prisma ORM then hands the migration to it and shows the result,[^POS-26841] and if the project has none, it says so when somebody asks for it ([ADR 365](../../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)).[^POS-12984]

[^POS-43763]: **POS-43763.** Neither the command line nor Prisma ORM may provide a preflight service, which evaluates before a deploy whether an operation of a migration would fail. *Applies to:* Every target. A target or an extension may provide such a service as an optional capability, and Prisma ORM then hands the migration to it and shows the result. `db migrate --dry-run` is no preflight service: of the possible failures, it shows only what the run would refuse before its first operation, and not a capability that the server lacks. *Why:* [ADR 365](../../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)
[^POS-26841]: **POS-26841.** A preflight service, which evaluates before a deploy whether a migration would fail, must come from a target, an extension or another general way to extend Prisma ORM, as an optional capability through which Prisma ORM hands it the migration and shows its result. *Applies to:* Every preflight service, also the one of the Prisma platform, which gets no more access than any other extension. Prisma ORM has none itself. *Why:* [ADR 365](../../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)
[^POS-12984]: **POS-12984.** If the user's stack has no preflight service, Prisma ORM must say so when a preflight is asked for. *Applies to:* Every target. *Why:* [ADR 365](../../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)

**An option is named after what it does.**[^POS-19628] `--to` names a contract that a database is to satisfy after a change. `db sign` changes nothing in the schema, so it takes the contract without `--to`, as the thing that is signed.

[^POS-19628]: **POS-19628.** An option must be named after what it does. *Applies to:* Every command of the subject Migrations. For example, `db sign` changes nothing in the schema, so it takes its contract without `--to`.

**One command runs migrations in every environment.** What differs is the database, and the contract that it has to satisfy. So there is no `migrate dev` and no `migrate deploy`.[^POS-78044] In CI, too, the only database that is ever changed is the one that the deploy is for.[^POS-51674]

[^POS-78044]: **POS-78044.** One command, `db migrate`, must run migrations in every environment, without a variant for development or for deploys, such as `migrate dev` or `migrate deploy`. *Applies to:* Every command of Prisma 8. The database and the contract to reach differ between environments, and not the command. *Why:* [Migrations](../migrations.md#a-team-can-record-in-a-database-which-changes-are-allowed-there)
[^POS-51674]: **POS-51674.** Prisma ORM must have no mode for CI that changes any database other than the one that the deploy is for. *Applies to:* Every command and every target.

## Which command answers which question

| Question | Command |
| --- | --- |
| Which migrations are still to run on this database? | `migration status` |
| What will this deploy run, or why would it be refused? | `db migrate --dry-run` |
| What has run on this database, and when? | `migration log` |
| Which migrations are there? | `migration list` |
| How are they connected? | `migration graph` ([Drawing the migration graph](drawing-the-graph.md)) |
| What does this one do? | `migration show` |
| What does this branch change for each environment? | `migration graph` and `migration ref list`, compared with the main branch |

`migration list` and `migration graph` show much the same files. They are two commands because the reader wants two different things. There is no `migration ref show`,[^POS-55054] because a ref is so small that `migration ref list` shows all of it.

[^POS-55054]: **POS-55054.** There must be no command `migration ref show`. *Applies to:* `migration ref list` shows all of a ref.

Whoever types a command that was removed, or one of Prisma 7, gets the command that takes its place, if there is one, and a short reason.[^POS-41067] So they find the new commands without searching the documentation.

[^POS-41067]: **POS-41067.** A command that was removed, or one of Prisma 7, must name the command that takes its place, with a short reason. *Applies to:* Every command of the subject Migrations. If nothing takes its place, as for `db seed` and `db execute`, the error says so and names the documentation.

## Git is the model

The model of contracts and migrations follows Git, and where a concept matches one of Git's, its name comes from there, such as *ref* and `log`, or the `^` for the contract that a database satisfies before a migration:

| Git | Prisma ORM |
| --- | --- |
| Commit, and its hash | Contract, and its storage hash |
| Patch, as `git format-patch` writes it | Migration |
| Branch | Ref, named after an environment |
| Working tree | The live database |
| `git checkout <ref>` | `db migrate --to <ref>` |
| `git log` | `migration log` |
| `git revert` | Another migration, which makes a database satisfy an earlier contract again |

The key divergence is what a migration is. In Git, a commit is stored and the difference between two commits is worked out. Here, the difference is stored as well, because somebody has to review it and run it. So a migration is a patch and not a commit, and no command that writes one is called `commit`.[^POS-91033]

[^POS-91033]: **POS-91033.** The names of commands follow the words of Git where a concept matches one of Git's, and no command that writes a migration is called `commit`. *Applies to:* Commands of the subject Migrations. A contract is like a commit, a migration like a patch between two commits, a ref like a branch, and the live database like the working tree. Advice may say to commit migration files to Git.

Two other names were turned down: `freeze` for planning a migration, because nobody talks like that, and *baseline* as a kind of migration. A migration for an empty database is an ordinary one, and needs no command of its own.[^POS-40103]

[^POS-40103]: **POS-40103.** A migration from the empty contract is an ordinary migration, and no command or file format may treat it as a kind of its own. *Applies to:* Every migration that is called a baseline. *Why:* [Planning a migration](planning.md#for-which-databases-a-migration-can-be-planned)
