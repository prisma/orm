---
type: Subject Page
title: "The planner and the runner"
description: "Which part of Prisma ORM does what in a migration: the planner, the runner, the check of a schema, the control client and the command line. How to find the place for a new kind of change, a new check or a new error, and what somebody brings who adds a database. For example: the planner never asks the user, but lists what a plan would lose. What users see of this belongs to \"Planning a migration\" and \"Running a migration\", and what a target consists of to \"Databases\"."
x-belongs-to: /design/subjects/migrations.md
---

# The planner and the runner

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

The *planner* works out which operations are necessary to change a database, and the *runner* carries them out there. You need to know how they share the work if you change Prisma ORM, write the support for another database, or call Prisma ORM from a program of your own.

Both are made for a certain database, and belong to its *[target](../../glossary.md#target)*, the part of Prisma ORM with the support for this database. Two other parts connect them with the user:

- A **command**, such as `db update`, reads the migration files, calls the planner or the runner, and makes sure that nothing is lost without consent. It is the same for every database.
- The **command line** talks to the user. It asks the questions, shows the result, and says what to do next.

The three main commands use the planner and the runner like this:

- **`migration plan`** calls the planner, asks the user about losses, and writes the migration.
- **`db update`** calls the planner with the schema of the live database, asks the user, and calls the runner.
- **`db migrate`** has nothing to plan or to ask. It checks the files and the migration graph, and calls the runner.

Other programs can run `db update` and `db migrate` without the command line, through the *control client*, a set of functions in TypeScript. They then talk to their users themselves. Migrations are planned only on the command line.

If you want to add something to Prisma ORM, ask what your code has to know, and put it where this is known. The example is `tidy-parcels` from [Planning a migration](planning.md), a migration that renames a field, drops the table `Coupon`, and converts the weight of a parcel.

## The planner never guesses what the author meant, for example whether a field was renamed

The planner works out the operations from the new contract, from the old one or the live schema, and from the flags `--rename`, `--convert` and `--backfill`. If you teach it a new kind of change, there are three rules:

1. **If the two contracts show what is meant, plan it.** The model `User` is in both, and only its table has another name. To read this as a renamed table is no guess.
2. **If they don't show it, don't guess.** `name` is gone and `fullName` is new. Plan what the contracts show, a dropped and a new column, and let the author say if it is a rename. Don't plan a rename with a warning because the two fields have the same type.
3. **If it can't be done safely, refuse it,** even if the wish is clear. Rows could be taken for those of another model, for example, or a repeated run could do damage. If your target doesn't support a flag such as `--rename`, refuse it, too, and never ignore it.

For a new required field without a default in the contract, the planner for PostgreSQL, SQLite or MongoDB takes a safe value of the type for the existing rows, if there is one, and reports this ([which fields have one](planning.md#migration-plan-can-fill-in-a-new-required-field-in-the-rows-that-exist-already)). This is no guess at what the author meant. The command tells them the value, and in `migration plan`, they can choose another with `--backfill`. No other value is made up.

The planner gives each operation its [class](planning.md#the-class-of-an-operation-such-as-destructive-says-whether-it-can-lose-data), such as `destructive`, because only the planner knows what was there before. Whether a new type can lose something, for example, depends on the old one.

The planner plans nothing for tables that belong to somebody else. These are the tables of [other contract spaces](contract-spaces.md), and those for which the contract says so by a *control policy*. With the control policy `tolerated`, it may create a missing table, but never change an existing one.

A target has only one planner, for `migration plan`, `db init` and `db update`. It writes `ops.json` and `migration.ts` from the same plan. So a new kind of operation has to appear in both.

## The planner lists what a plan would lose, and the command line asks the user

The planner returns a list with each plan: what would be lost, on which models access to the rows would change, and which temporary values it has filled in. If you add an operation that loses data, let the planner put it on this list. It doesn't refuse the operation, and prints no warning and no question. It has no terminal, and perhaps another program has called it, without a user in front of it.

The command compares the list with the flags that the user has passed. For what is still open, it calls back whoever has called it. The command line then shows a prompt, and another program answers in its own way. Nothing is written or changed before every question is answered.

`--delete` never reaches the planner, because it is a consent, and the plan is the same with it and without it. `--rename` does reach the planner, because it changes the plan.

`migration plan` asks about losses, and `db update` also about access to the rows. In `db update`, the [policies of the database](policies.md) come first. What they permit isn't asked about, and what they forbid is refused. `db migrate` never asks.

## The command checks the migrations in the repository before it calls the runner

To check what the files and the graph can show is the task of the command, and not of the runner, because the command has read all migrations. In `db migrate`, for example, it finds out whether a migration starts or ends at the contract in the signature. (`db update` doesn't check this for the application, because you can use it if a database is outside the graph. For an extension, it does, because it runs the extension's migrations.)

Reading the files and judging them are separate. The files are read, every fault is noted, and each command decides what the faults mean for its own task. If reading stopped at the first damaged file, `migration check` could never report the second fault. Commands that only show migrations, such as `migration list` and `migration graph`, show what is there. `migration check` reports all faults. And those that change or verify a database, such as `db migrate` and `db verify`, refuse. There are two exceptions. A file whose format version this release doesn't know, or that has none, stops every command. A ref with an unknown field stops every command but `migration check`.

A command reads the files once, and all its parts work with what was read. So they can't come to different views of the same files.

## The runner carries out the operations, and never adds or changes one

The runner carries out the operations that it is given, and only skips one whose work is done already. If it notices that an index is missing, it doesn't create it, because then something would happen that nobody has reviewed. These are its tasks:

1. It takes the lock, if the database has one.
2. For each migration, it checks that the signature names the contract at which the migration starts. It runs the operations with their checks, and writes the signature and the [ledger](../../glossary.md#ledger).
3. Before the last signature, it compares the schema with the contract at the end of the path.
4. If the user has passed `--permit-policy-change`, it writes the [policies](policies.md) into the database.
5. It releases the lock, also after a failure.

A new check belongs in the runner if only the live database can answer it, or if the answer must stay true while the run has the lock. For example, the runner of a SQL database asks whether the server has the capabilities that the contract requires. And each runner compares the signature and the policies again, although the command has read both already. Somebody could have changed them in between.

The runner compares no signature for the application in `db init` and `db update`, because their plan was made from the live schema, and not from a contract. `db update` has to work even if the database has drifted. (`db init` [fails if the signature names another contract](changing-a-database.md#set-up-a-new-database-with-db-init-if-you-will-change-it-with-db-update-and-otherwise-with-migrations), but this isn't a check of the runner.)

The runner doesn't use the driver of a database directly, but only interfaces. So it can be tested without a database, and works unchanged with another driver ([ADR 198](../../../architecture%20docs/adrs/ADR%20198%20-%20Runner%20decoupled%20from%20driver%20via%20visitor%20SPIs.md)).

## `db migrate` and `db verify` compare a schema by the same function, so they agree unless you pass `--strict`

If `db migrate` finds that a database has everything in the contract, `db verify` finds the same, unless somebody asks for more with `--strict`. Both use one function for the comparison, and so does `db sign`.

`db migrate`, `db verify` and `db sign` never call each other. If you need something that another command does, take it out of that command as a function, and let both use it. A command is one thing that a user wants done, with its own report and its own entry in logs. If `db migrate` called `db verify` at its end, a single `db migrate` would look like two ([ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Domain%20actions%20vs%20composable%20primitives%20in%20the%20control%20plane.md)).

## After a failed run, the command line, and not the runner, says what the user can do next

An error message says what the user can do next, and this advice comes from the part that knows the way out: from the command line if a run has failed, and from the planner if it has refused to plan a change ([ADR 245](../../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)):

- **The planner has refused a change.** The way out is another change of the contract, or a migration written by hand, and only the planner knows which. If you add a refusal, say how the user gets there, and offer no way that they can't follow to the end.
- **A run has failed.** The command line knows which command the user has given, with which configuration, and from which folder. The runner doesn't, so its error can't say "run `migration plan` again". It reports what has happened: which operation failed, how many rows were in the way, whether the database was changed. The command line writes the advice from that. If you add a failure to a runner, add the facts that the advice needs. The command line goes only by these facts, and never by an error code that only PostgreSQL has, for example.

Another program that uses the control client gets the same facts, and writes its own advice. It also has to see to the [refs](refs.md) itself. After a run on the development database, the command line records the contract in the ref `db`. The control client changes no ref.

## You can add support for another database without changing the framework

Everything that is particular to one database is in its *target*, so you support another database by writing a target. For migrations, it needs:

- the operations that this database can do, and the functions with which authors write them
- the planner, which writes `ops.json` and `migration.ts`
- the runner
- a function that works out from a contract the schema that satisfies it, in the form in which the planner also gets the schema of a live database. With it, `migration plan` can plan without a database
- a function that says which operations change who can see the rows. It must go by what an operation does, and never by its label
- the function that compares a schema with a contract
- the tables in which Prisma ORM keeps its own records, with the migrations that create them

The target also has an *[adapter](../../glossary.md#adapter)*, with the code behind the interfaces that the runner calls. It runs the commands in the database, reads the schema, and reads and writes the signature, the policies and the ledger. A change of data takes the same driver as the queries of the application, and on MongoDB also the same adapter.

The *framework*, the part of Prisma ORM that all databases share, gives you the migration graph and its paths, the reading and checking of the files, the comparison of the policies, and the commands. It also defines what every operation looks like: prechecks, the work itself, and postchecks.

The framework never asks which database it works on. Nor does it have a field that only one database needs, and it does nothing that is the task of a target. For example, the planner for MySQL has no renames. So the target of MySQL itself refuses the `--rename`, and no `if (target === 'mysql')` goes into the framework.

Much of a target exists already if your database is a SQL database. What the SQL databases have in common is in their *[family](../../glossary.md#family)*: most of the work with `--rename` and the other flags, the comparison of schemas, and how a step or a check is written in `ops.json`. A target can also build on another one of its family. MariaDB uses the planner and the runner of MySQL, so a change to these reaches both. A database that is neither SQL nor like MongoDB needs a family of its own ([Databases](../databases.md)).

The framework stays small in this way, and what differs by database can change without touching it. Users have something from it, too. The migration graph, the signature and the commands are the same everywhere. If you know migrations on one database, you have only the particulars of the next one to learn.
