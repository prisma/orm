---
type: Subject Page
title: "The commands for migrations"
description: "How the commands that plan, run and check migrations are divided and named, so that people and agents can tell what a command does before they run it. For example: no command writes a migration and runs it in one step. What a single command does stands in \"Changing a database\", \"Refs\" and the pages on planning and running, and what all commands have in common in \"Command line\"."
x-presents: [POS-92159]
x-belongs-to: /design/subjects/migrations.md
---

# The commands for migrations

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md).

Prisma ORM has separate commands for writing migrations, running them and checking them. **Each command has to show, before it is run, what it acts on and what it changes.** The commands are written for software agents first and for developers second, and an agent chooses a command by its name and its help. After these come database administrators who review migrations, operators of deploys, and authors of extensions. What developers see may be a selection with simpler labels, but never a second vocabulary. The words of a command are technical and exact, and a program can check its result ([Command line](../command-line.md)).[^POS-79843]

[^POS-79843]: **POS-79843.** The commands and their messages are written for software agents first and for developers second, so their words must be technical and exact, and their results checkable by a program. *Applies to:* Every command of the subject Migrations.

## Two words, one for the files and one for the act

`migration` is always a noun and means the files in the repository. `migrate` is always a verb and means changing a live database along the migration graph.[^POS-39113] So `migration plan` writes a migration, and `db migrate` runs it. A migration is run, or executed, and not "applied".

[^POS-39113]: **POS-39113.** The word `migration` must be used only as a noun, for the files, and `migrate` only as a verb, for changing a database along the migration graph. *Applies to:* Command names, messages and documentation.

A database has a *state*: its schema, its data, its signature and everything else in it. A contract in the migration graph is no state, because it says only what the application needs.[^POS-58173]

[^POS-58173]: **POS-58173.** A migration must be a transition from one contract to another, and the nodes of the migration graph are contracts, never states of a database. *Applies to:* Every migration on every target. The `from`-contract and the `to`-contract of a migration that changes only data are the same. A database has a state, and its signature records which contract this state claims to satisfy. *Why:* [Migrations](../migrations.md#db-migrate-runs-the-migrations-that-a-database-still-needs)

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

People and agents have to be able to tell from the verb in which of the four fields a command stands: `plan`, `update` and `set` change something, `check`, `verify` and `status` don't. The first word isn't enough for this. The help has to say it, too, and `--dry-run` shows what a command would change in a database.[^POS-80949]

[^POS-80949]: **POS-80949.** The help of a command must make clear whether it changes anything, and whether it connects to a database. *Applies to:* Every command of the subject Migrations.

A command that did both would leave two things to repair when it fails, and nobody could review the files before they take effect. The one thing that a command which changes or signs a database may write into the repository is a record of it: a ref that names the contract, with the contract's snapshot.[^POS-13582] `migration plan` never connects, and couldn't know otherwise which contract the database satisfies ([Refs](refs.md#which-commands-move-a-ref)). `contract infer` reads a database in order to write a file, but changes only the file.

[^POS-13582]: **POS-13582.** A command must either work on the files of the repository or change a database, and not both. *Applies to:* Every command. A command that changes or signs a database may write a record of it into the repository: a ref and the snapshot of its contract, and `db sign` one of these for each contract space that it signs. `contract infer` reads a database and writes a file, but changes no database.

## One step, one command

**To write a migration and to run it are two commands,** because the review belongs between them.[^POS-92159] Prisma 7's `migrate dev` did both. Here, no command does.

[^POS-92159]: **POS-92159.** No command may plan a migration and run it in one step, as `migrate dev` does in Prisma 7. *Applies to:* Every command of Prisma 8. `migration plan` and `migration new` write a migration, and `db migrate` runs it. *Why:* [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run)

**A check is a command that somebody asks for.** `db verify` says whether a live database satisfies its contract, and `migration check` whether the files are intact. They have different names, so that nobody has to ask which kind of verification is meant.[^POS-20073] What `db migrate` checks in order to run safely, such as the schema at the end, is part of the run. Beyond that, no command checks for drift or for faults in the files as a hidden side effect.[^POS-70796]

[^POS-20073]: **POS-20073.** Each kind of verification must have a command name of its own. *Applies to:* `db verify` for a live database, and `migration check` for the files.
[^POS-70796]: **POS-70796.** A check for drift or for faults in the migration files must be a command of its own that the user asks for by name, and never a hidden side effect of another command. *Applies to:* `db verify` and `migration check`. What `db migrate` checks to run safely, such as the hashes of the migrations, the signature and the schema at the end, is part of the run.

**An option is named after what it does.** `--to` names a contract that a database is to satisfy after a change. `db sign` changes nothing in the schema, so it takes the contract without `--to`, as the thing that is signed.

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

`migration list` and `migration graph` show much the same files. They are two commands because the reader wants two different things.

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
