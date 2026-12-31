---
type: Subject Page
title: "The commands for migrations"
description: "Which command does what to the repository or to a database, how a contract or a migration is named on the command line, and what takes the place of Prisma 7's commands. Then why the commands are divided in this way, and the rules for new ones and for the words in messages. For example: no command writes a migration and runs it. What all commands of Prisma ORM have in common belongs to \"Command line\"."
x-belongs-to: /design/subjects/migrations.md
---

# The commands for migrations

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

With the commands for migrations, you write and check a project's migrations, run them in a database, or change a database without a migration. The verb and the help of each command tell you whether it changes anything, and whether it touches a live database, so that you know this before you run it. The commands are made for software agents first, which work for a developer, and for developers second.

These are the commands for one change, the required country on [Migrations](../migrations.md):

```bash
prisma contract emit                    # writes the new contract
prisma db update                        # tries it out in the author's own database
prisma migration plan --advance-ref production --name require-country --backfill User.country
node migrations/app/…/migration.ts      # the queries are filled in: writes ops.json
prisma migration check                  # in the pull request: checks the files
prisma db migrate --to production       # in the deploy: runs the migration
prisma db verify                        # does the database satisfy the contract?
```

The first sections help you to choose a command and to run it. From [No command changes both](#no-command-changes-both-the-repository-and-a-database-except-to-record-in-a-file-which-contract-the-database-has-now) on, the design is explained, for whoever adds a command, or writes help, errors or documentation.

## A command changes a database, writes files, or only reads

Some commands change a database, some write files in the repository, and some only read. The first word of a command doesn't show which: `migration status` reads a database, and `migration plan` writes files. This table does:

| You want to | Command |
| --- | --- |
| **Change a database.** These commands may also record in a ref what they did | |
| Run the migrations that it still needs | `db migrate` |
| Make its schema satisfy a contract, without a migration | `db update` |
| Create what it lacks, and nothing else | `db init` |
| Record that it satisfies a contract, without changing its schema | `db sign` |
| **Read a database** | |
| See whether it satisfies its contract | `db verify` |
| See which contract its signature names, and which migrations it still needs | `migration status` |
| See which migrations a `db migrate` would run there, or why it would be refused | `db migrate --dry-run` |
| See what has run there, and when | `migration log` |
| See its schema | `db schema` |
| **Write files** | |
| Write the contract from your models | `contract emit` |
| Write a contract source from an existing PostgreSQL database | `contract infer` |
| Write a migration from two contracts | `migration plan` |
| Begin a migration that you write by hand | `migration new` |
| Compile a migration into `ops.json` | `node <migration>/migration.ts` |
| Change a ref | `migration ref set`, `delete`, `invariant`, `policy` |
| **Read files** | |
| Find damaged files and gaps in the migration graph | `migration check` |
| See the migrations, their graph, or one of them | `migration list`, `migration graph`, `migration show` |
| See the refs | `migration ref list` |

Run `migration status` if you don't know what to do after `contract emit`. It prints the `migration plan` that is needed next, or none if migrations already lead to the new contract. [Changing a database](changing-a-database.md) says when `db update` is enough and when a migration is needed.

A command that needs a database takes the URL after `--db`, or else the connection in `prisma.config.ts`.

## `db update` asks by default before it deletes data, and `db migrate` never asks

`db update` asks before it deletes data, unless the database permits this without a question. `db migrate` doesn't ask, because `migration plan` has asked already about each loss that it planned. But `migration plan` doesn't ask about the removal of row-level security, and doesn't see what an author writes by hand. The review has to find both. A database can also [forbid the loss of data altogether](policies.md).

A command that has a question [stops](../command-line/what-a-script-can-rely-on.md) if nobody is there to answer, as in CI.

`db migrate`, `db update` and `db init` show with `--dry-run` what they would do. `db sign` has no dry run. It leaves the application's tables alone, but it determines where the next `db migrate` begins.

Commands that write files change no database now, but they can decide what happens to one later: a changed ref `production` determines the next deploy.

## You can name a contract by its hash, by a ref or by the migration that leads to it

In a command, you name a contract by its hash, by a *ref*, which is a file that gives a contract a name, or by a migration, which stands for the contract to which it leads:

| Form | Example | It names |
| --- | --- | --- |
| A storage hash, or at least its first six characters | `c41e07` | The contract with this hash |
| A ref | `production` | The contract that the ref names at the moment |
| The directory of a migration, by name or path | `20260117T1042_require_country` | The contract at the end of the migration |
| The same with `^` | `20260117T1042_require_country^` | The contract at its start |

For an environment, use its ref. A ref can also require data invariants and declare policies. So `db migrate --to production` also runs the data changes that production still needs, and refuses if the database's policies differ from those in the ref. With the hash of the same contract, neither would be looked at.

If you name no contract, `db migrate` and `db update` bring the database to the emitted one, `migration plan` writes the migration to it, and `db sign` signs it. A plan starts at the ref `db`, unless you name another start with `--from`, or a ref with `--advance-ref`. `db migrate` always starts at the contract in the database's signature.

Some arguments also take these names:

| Name | It means | Accepted by |
| --- | --- | --- |
| `@contract` | The emitted contract | `--to` of `db migrate` and `migration status` |
| `@db` | The contract in the database's signature, or the empty contract if there is none. This isn't the ref `db` | `--to` of `db migrate` and `migration status` |
| `@empty` | The empty contract | `--to` of `db migrate` and `migration status`, `--from` of `migration plan` and `migration new` |

A migration itself is named by its directory, or by its *migration hash*, of which six characters are enough. In a script, the migration hash is better, because it survives a renamed directory. The argument decides what is meant: after `db migrate --to`, six characters are the beginning of a contract's hash, and after `migration show`, of a migration's. So the help says `<contract>` or `<migration>`, and has no common word for both.

A name that fits more than one thing is refused. Users choose the names of the directories, and somebody could call one `1f3b7c4a`, which is also the beginning of a hash. The command doesn't guess. It lists the candidates, and a longer hash or another form settles it.

## `migration check` checks the files, and `db verify` a database

`migration check` reads the files, and finds damaged ones, gaps in the migration graph, and refs to a contract at which no migration starts or ends. `db verify` connects to a database and says whether it satisfies its contract. Each has a verb of its own, so that nobody takes one for the other.

A check runs only if somebody asks for it by name. What a command needs to know for its own safety is no such check. `db migrate` compares the hashes of the migrations, the signature, and at the end the schema, because it couldn't sign the database otherwise. But it doesn't look for drift, and if there is nothing to run, it compares no schema at all. [That is what `db verify` is for](verifying.md).

## The error for a Prisma 7 command names its replacement, if there is one

If you type a command of Prisma 7, the version before this one, the error names the command that takes its place, and gives a short reason. So people and agents find the new commands without searching the documentation. Nothing runs instead. The same happens with early commands of Prisma ORM that are gone. If nothing takes the place of a command, as for `db seed`, the error says so and links to the documentation.

| Prisma 7 | Now |
| --- | --- |
| `migrate dev` | `contract emit`, `migration plan`, `node …/migration.ts`, and after the review `db migrate` |
| `migrate deploy` | `db migrate` |
| `migrate status` | `migration status` |
| `migrate diff` | `db update --dry-run`, or `migration plan` to get a migration |
| `migrate resolve` | `db sign <migration>`. It signs only a database that satisfies the contract at the end of the migration, and [runs none of its data changes](verifying.md#a-signature-from-db-sign-doesnt-say-that-a-migration-has-run) |
| `migrate reset` | `db update`, or `db migrate` for a database that changes only through migrations. Neither empties the database: there is no reset |
| `db push` | `db update`, or `db init` for a new database |
| `db pull` | `contract infer`, on PostgreSQL |

The error also says how to run the old command with Prisma 7's own command line, because a project can still use Prisma 7 beside Prisma ORM. For the `migrate` commands that change or judge a migration history, it adds that this is right only as long as Prisma 7 owns the project's migrations.

## No command changes both the repository and a database, except to record in a file which contract the database has now

A command that changes or signs a database writes at most a record of this into the repository, and a command that writes files changes no database. `migration plan` writes a migration and leaves every database as it is. `db migrate` runs it and leaves the migration as it is. If one command did the work on both sides, its files would take effect before anybody could look at them, and a failure halfway would leave two things to repair.

The record is a copy of the contract that the database has now, and a ref that names it. It is necessary because `migration plan` never connects to a database, and couldn't know otherwise where the author's own database stands. [Refs](refs.md) says which command changes which ref.

## Writing a migration and running it are two commands

`migration plan` writes a migration, and `db migrate` runs it, so that the team can review the operations in between. In Prisma 7, `migrate dev` emitted, planned, ran the migration and looked for drift, all in one. Prisma ORM has no such command.

`db update` plans and runs at once, for databases that need no review, such as the author's own while a model is still changing. It compares the database with the contract, pays no attention to the application's migrations, and leaves nothing behind that could run in the next database. So we don't call what it does a migration.

## `db migrate` is the same command in development and in production

`db migrate` runs the migrations that lead from the contract in the signature to the target contract, in whatever database this is. What differs is the database: `--to` says which contract it should satisfy, and the database itself records which changes it allows. So there is no `migrate deploy`, and no other command for one environment. Many tools have two, because their command for development also plans and checks. Here, planning and checking are commands of their own.

No command has a mode for CI that changes a database other than the one that the deploy is for. So none tries the migrations somewhere else first.

Production is protected by [the policies that it records](policies.md), and not by the name of a command. Every command that changes the schema obeys them.

## Refs, `log`, short hashes and `^` follow the example of Git

Where something in Prisma ORM is like something in Git, the commands take over Git's word or its idea, because people and agents already know it.

| Git | Prisma ORM |
| --- | --- |
| Commit, and its hash | Contract, and its storage hash |
| Branch, or ref | Ref |
| Patch, as from `git format-patch` | Migration |
| Working tree | The live database. `db migrate` changes it, as a checkout changes the working tree |
| `git checkout <ref>` | `db migrate --to <ref>` |
| `git log` | `migration log` for what has run, `migration list` for what is in the repository |
| `git revert` | Another migration, which leads to an earlier contract |

The likeness ends at the migration. Git stores commits, and works out the difference between two of them when somebody asks. Prisma ORM stores the difference as well and gives it a name, because people review it and a database runs it. So a migration is a patch and not a commit, and no command that writes one is called `commit`.

There is no `HEAD` and no `~2`. "The contract before this one" would often have no clear answer, because several migrations can lead to the same contract. A migration starts at exactly one. So `^` is allowed after a migration, and not after a ref or a hash.

## A *migration* is always a change to the database that is kept as files, and to *migrate* always means to run migrations

*Migration* is used only as a noun, for a change to the database that is kept as files, and *migrate* only as a verb, for changing a database along the migration graph. So `db update` changes a database, but doesn't migrate it.

The words of the commands are technical and precise, and a program can check what they say, because an agent takes a word literally. Texts for developers may leave some of these words out, or give one a simpler label, but there is no second vocabulary for them.

The words also show who does what. A contract is *emitted*, because the user has written the models, and Prisma ORM only makes the contract from them. A migration is *planned* and then *compiled*: Prisma ORM writes a first version, the author completes it, and running `migration.ts` turns it into operations. If a migration were called emitted, too, nobody would see that the author still has work to do.

These are the words that are most often confused:

| Write | Instead of | Because |
| --- | --- | --- |
| A migration *ran*, or was *executed* | *Applied* | A migration is executed, like a program |
| *Contract*, for what a database should satisfy | *Schema* | A schema is what a live database has. A contract lists what it must have. "PostgreSQL schema" and "Prisma schema" are written in full |
| *Contract*, for a node of the migration graph | *State* | The state of a database includes its data. A migration that changes only data has the same contract on both sides |
| *Migration hash* | *Hash* | *Hash* alone means the storage hash of a contract |
| *Ops*, on the command line | *Operations* | "Operation" is also a word for what a query does |
| A migration from the empty contract | *Baseline* | It is a migration like all others |

Where the migration graph is meant, a migration may be called a *migration edge*, and never just an *edge*. Words from the code, such as "routing" for finding a path through the migration graph, don't appear in anything that users read. The [glossary](../../glossary.md) has the definitions.

## A new command must say in its verb and help whether it changes a database

The verb and the help of a command say whether it changes anything, and whether it touches a live database. `migrate`, `update` and `verify` are for a database, `plan` and `check` for files.

The first word of a command is its subject: `db` for a live database, `contract` for contracts, and `migration` for migrations, their graph and refs. It doesn't say what the command connects to. `migration status` and `contract infer` read a database, but the one answers a question about migrations, and the other writes a contract. There is no `migration ref show`, because `migration ref list` shows all of a ref.

An option is named after what it does. `--to` stands for movement, towards the contract that is named. `db sign` moves nothing, so it takes the contract that it signs without `--to`.

If we made one exception to these rules, nobody could tell from a command's name and help any more what it is going to do. Suppose that somebody proposes `prisma db deploy` for small teams, which plans the missing migration and runs it. It changes the repository and a database at once, it leaves no time for a review, and its name says when it is to be used and not what it does. So it doesn't fit, and a team that wants no review already has `db update`.
