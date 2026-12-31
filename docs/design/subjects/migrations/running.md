---
type: Subject Page
title: "Running a migration"
description: "What `db migrate` does in a database: which migrations it runs, when it refuses, how it checks each operation, when it updates the signature, and what is left if a run fails. What happens when two runs meet, and which postcheck an operation needs. For example: a failed run is repeated with the same command, and skips what is done already. What a team can find out beforehand belongs to \"Checking a migration before the deploy\", and what a database allows to \"The change policy and the data protection policy\"."
x-belongs-to: /design/subjects/migrations.md
---

# Running a migration

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

`db migrate` brings a database to the contract that your application needs, by running the migrations that lead there. Three things make this safe. It checks the database before and after it changes something. It skips what is done already, so a run can be repeated. And after each migration that has succeeded, it records in the database to which contract this led, in the *[contract signature](../../glossary.md#contract-signature)*. It relies on no list of scripts that once ran, and on no trial in another database.

If `db migrate` has stopped, first look whether it has refused or failed:

- **It has refused** to begin. The tables of your application and its extensions haven't been changed.
- **It has failed** while it was working. PostgreSQL and SQLite undo everything that the run did to your tables. MySQL, MariaDB and MongoDB keep what has been done.

The error says what was wrong, and whether the database was changed. In most cases, you correct the cause and run the same command again. It goes on from where the database is.

The example continues that of [Planning a migration](planning.md). Production, on PostgreSQL, is at contract E, and two migrations behind. `add-tracking` leads to F, and adds the optional field `Parcel.trackingCode`. `tidy-parcels` leads from F to G. Among other things, it renames `User.name` to `fullName`, adds a required field `phone`, drops the table `Coupon`, and turns the weight of a parcel from a text in kilograms into a whole number of grams. The [ref](refs.md) `production` names G, and the deploy runs:

```bash
prisma db migrate --to production
```

## `db migrate` takes the shortest path from the contract in the signature to the contract of your code, or to one that you name with `--to`

The *target contract* of `db migrate` is the one that `--to` names, or else the contract of the present code, and the start is the contract in the database's signature. In the example, the signature of production names E, and the ref `production` names G. So `db migrate` runs `add-tracking` and then `tidy-parcels`.

If several paths lead to the target, `db migrate` takes the shortest. A [ref can also require data changes](refs.md), by the ids that are called *[data invariants](../../glossary.md#invariant)*. Then `db migrate` takes the shortest path that makes the required changes which this database hasn't had yet, and refuses if there is none. If two paths are equally short, a fixed rule decides, so that the same files give the same path everywhere. `migration status` and the [dry run](previewing.md) use the same code, so they show the path that a run will take.

A database without a signature counts as empty. If yours has tables already, [sign it first](verifying.md#if-a-database-has-its-tables-already-you-sign-it-with-db-sign).

If the project uses extensions with migrations of their own, `db migrate` runs these first, and then those of the application ([Contract spaces](contract-spaces.md)).

Let `db migrate` connect to the database itself, and not through a service with a cache, such as Cloudflare's Hyperdrive, because it has to read the signature as it is now. And run it in CI, in a deploy or on your own computer, but not in a serverless request, which may end before the work is done.

## `db migrate` first checks the files, the migration graph and the database

`db migrate` checks the files, the graph and the database before it runs the first operation, and refuses if something is wrong there. A refused command changes nothing in the tables of the application and its extensions, but it may already have brought Prisma ORM's own tables up to date. What it only finds out while it works isn't a refusal, but a [failure](#after-a-failed-run-correct-the-cause-and-run-the-same-command-again).

`db migrate` refuses if no path leads to the target. A common cause is a missing migration: somebody changes the models, plans no migration, and runs `db migrate` without `--to`. The error names the `migration plan` to run. (With `--to production`, there would be no refusal and nothing to run, because the ref still names the old contract. [`db verify`](verifying.md) notices that.)

Other common cases:

| `db migrate` refuses, because | What to do |
| --- | --- |
| no path has a data change that the ref requires | Write a migration that has it ([Refs](refs.md#db-migrate-refuses-if-it-would-leave-out-a-data-change-that-the-ref-requires-and-the-database-hasnt-had)) |
| a migration doesn't match its hash, has an open placeholder, or doesn't match its `migration.ts`, if this file is there | Correct the files ([The files of a migration](migration-files.md)) |
| no migration starts or ends at the contract in the signature | [Use new migrations or `db update`, not a reset](changing-a-database.md#if-the-contract-in-a-databases-signature-is-in-none-of-your-migrations-the-database-needs-no-reset) |
| the server lacks a [capability](../../glossary.md#capability) that the contract lists, for example one that only a newer version has. Only SQL databases are checked for this | Upgrade the server, or take the capability out of the contract. This isn't drift, and no migration can change it |
| a policy of the database forbids the change | Correct what you were about to do, and leave the policy alone ([The change policy and the data protection policy](policies.md)) |
| the ref declares other policies than the database has | Report it to whoever owns the database |

Each error leads to something that you can do, and this is never to reset the database. The reader is often an agent, and does what the message says.

## `db migrate` runs exactly the reviewed operations

`db migrate` takes the operations from `ops.json` as the team has reviewed them, and works out none from the contract. They are data, lists of finished commands without code of their own. Whatever depends on the contract or on the version of Prisma ORM was worked out when the file was written ([The files of a migration](migration-files.md)). If an index of the contract is missing at the end, `db migrate` doesn't create it, but fails.

On a SQL database, Prisma ORM never writes the values of a change of data into the SQL. In `ops.json`, they stand beside the SQL, and they go to the driver as parameters.

## `db migrate` checks the database before and after each operation

`db migrate` uses the checks of an operation to skip work that is done already, and to stop if the database isn't as expected. A migration is planned from files, and the real database can differ from them. So an operation brings its own checks along, and doesn't rely on those of another one. When the column `name` is renamed to `fullName`, the *precheck* asks whether there is a `name` and no `fullName`, and the *postcheck* asks for the opposite.

`db migrate` tries the postchecks first. If there are some and they all pass, the work is done already, and the operation is skipped. Otherwise it runs the prechecks, the operation, and the postchecks again. If one of these fails, the run stops. If a check looks for a table, a column or the like, the error message is written from what it expects, and never from the text that describes it.

A change of data on PostgreSQL and MongoDB has one query for both checks. This is `check`, which finds the rows that still have to be changed. If it finds none beforehand, there is nothing to do. Afterwards, it must find none. If the author leaves `check` out, nothing is checked, and the change is always made.

## `db migrate` signs the database with the next contract only if the migration has succeeded

The *contract signature* says which contract the database was checked against, and this was true when it was written. (On the way to the target contract, only the operations are checked, as described below.) The contract binds the application and its database: the database must have what the contract lists, and the application can use only this in its queries, unless it writes one in raw SQL, whose names Prisma ORM doesn't check. Every later run relies on the signature, so a migration that doesn't do what it promises can't change it.

Before each migration, `db migrate` compares the signature with the contract at which this migration starts, and stops if they differ. After the migration, it writes the next contract into the signature, and the data invariants that the migration has provided. After `add-tracking`, the signature names F.

`db migrate` compares the whole schema with the contract at the end of the path, here G, before it writes this contract into the signature. [`db verify`](verifying.md) without `--strict` makes the same comparison, so the two can't disagree. `db init`, `db update` and `db sign` make it, too, before they sign a database.

For a contract in the middle of the path, such as F, `db migrate` has checked only the operations, and not the whole schema. And a data invariant says that a change was made once, not that the data is still right.

## After a failed run, correct the cause and run the same command again

When you run the command again, it starts at the contract in the signature, and skips the operations whose postchecks pass. What the failed run has left behind depends on the database.

PostgreSQL and SQLite undo what the run did to your tables, because a run is one transaction there, with all its migrations. In production, for example, a few old parcels have the weight `1.2 kg` instead of `1.2`. PostgreSQL can't turn this into a number, so the conversion in `tidy-parcels` fails, and the run stops. Everything is undone, `add-tracking` included, and the signature names E as before.

MySQL, MariaDB and MongoDB keep what has been done, because they can't undo it. Suppose that this application ran on MySQL. Its author would have written `tidy-parcels` by hand, because Prisma ORM plans no renames and conversions there, and would have given each operation a postcheck. When the conversion fails, `add-tracking` is complete, and the signature names F. Of `tidy-parcels`, the column `phone` is there and `Coupon` is gone, but the weight is still a text. The schema satisfies neither F nor G. Even so, nobody has to repair it by hand.

Whatever the database, the author corrects the conversion so that it can read `1.2 kg`, runs `migration.ts`, and has the new operation reviewed. If staging has run this migration already, this is still allowed, because [nothing would have been different there](migration-files.md#you-can-correct-a-migration-until-it-is-deployed). Or somebody corrects the old parcels in the database, and the migration stays as it is. Then the deploy runs the same command again. On PostgreSQL, it starts at E. On MySQL, it starts at F, and skips the operations that are done.

On MySQL, MariaDB and MongoDB, some operations run a second time. Some have no postcheck, so `db migrate` can't see that the work is done. [Leave a postcheck out](#if-you-write-an-operation-yourself-its-postcheck-the-check-after-it-must-show-that-all-its-work-is-done) only if the operation does no harm twice. Others have one, but a later operation of the same run has changed what it looks for.

If an old version of the application is still running when a table is renamed or a column dropped, its queries for them fail. The application doesn't stop because of the signature ([Runtime and middleware](../runtime-and-middleware.md)).

## `db migrate` takes a lock, so that two runs don't change a database at the same time, except on MongoDB

`db migrate` takes a lock, if the database has one, so that a second run which starts at the same time waits or fails. Without it, both would take the same path and change the same tables. A run that has waited looks at the signature again:

- **It names the target already,** usually because both deploy the same commit. The run skips all operations and succeeds.
- **It names any other contract than the one at which this run was to start.** Then the run fails, even if that contract lies on its path. Start it again, and it looks for a path from where the database is now.

**Two deploys can make a change of data twice, if nothing in it checks whether it is done.** In a migration that changes only data, the contract is the same before and after. So the second run can't tell from the contract that the work is done, and runs the operations. How you prevent this depends on the database:

- On PostgreSQL, always write a `check`. The second run then finds nothing left to do.
- On MySQL and MariaDB, you write every change of data as raw SQL. Give the operation a precheck and a postcheck.
- On SQLite, you do the same in a migration that changes only data. If a migration also changes the contract, use a `dataTransform`. It has only `run` there, and no `check`, so write `run` in such a way that it changes nothing when the work is done.

The first migration of a new application can make a change of data twice, too. If both deploys begin while the database has no signature, neither of them expects one. So the second one doesn't notice that the first has finished.

On MongoDB, make sure that your deploys run one after the other, because it has no such lock. Two runs work there at the same time. If their migrations change the contract, the one that writes the signature second finds that somebody else has changed it, and fails. Prisma ORM doesn't repeat this run by itself. The two runs may have had different migrations, and you should learn that they met. A change of data can be made twice here even with a `check`, because both runs can look for the rows before either has changed them.

A run compares the [policies of the database](policies.md) once more when it has the lock, and fails if somebody has changed them meanwhile. It leaves the new ones in place. On MongoDB, which has no lock, it compares them before its operations and again after them, so it may notice a change only then.

## If you write an operation yourself, its postcheck, the check after it, must show that all its work is done

The *postcheck*, the check that runs after an operation, may pass only if the whole work of the operation is done. `db migrate` relies on it twice: afterwards to see that the operation has worked, and beforehand to decide whether to skip it. If it also passes in another situation, work is skipped that was never done.

Compare in a postcheck what the database reports as structure, such as the columns of an index, and never a text that it prints in a form of its own. (Two kinds of text can be compared: on PostgreSQL the type of a column, because the plan can predict how it is printed, and on SQLite a default or the stored `CREATE TABLE`, because SQLite keeps them as they were written.) Take an operation that changes the default of a column from `'open'` to `'closed'`. "The column has a default" sounds like a reasonable postcheck. But it passes for the old default, too, so the operation would be skipped, and the default would stay `'open'`. A postcheck that compares the text of the default is no better. PostgreSQL prints it in a form of its own, so the check could fail although the change has worked.

If the full effect can't be checked reliably, as with this default, there are three ways out, and only then ([ADR 038](../../../architecture%20docs/adrs/ADR%20038%20-%20Operation%20idempotency%20classification%20%26%20enforcement.md)):

- **Leave the postcheck out,** if the operation does no harm when it runs again.
- **Check less,** if the operation creates something. For a check constraint, compare the name and the kind, but not the condition. Without any postcheck, the operation would fail where the constraint exists. This has a price: a constraint of the same name with another condition is taken for the right one.
- **Write a change of data instead,** if the postcheck would pass before the operation as well as after it. This is so if a conversion changes the values of a column, but not its type. Then `check` looks at the rows.

The comparison at the end of the run finds most of what such a postcheck misses, but not everything.

## The ledger, the record of past changes, never decides which migrations run

The *[ledger](../../glossary.md#ledger)* is a record in the database of what has changed it and when, and `db migrate` doesn't use it to find the migrations of your application and its extensions. It goes by the signature. The ledger belongs to you, and if a run relied on it, its path would depend on how long you keep your records. If somebody has shortened the ledger, a deploy runs the migrations that it would have run anyway. What is lost is the history: `migration log` can't show it any more, and an error can't explain from it how the database came to its present contract. Prisma ORM itself only appends to the ledger.

Neither the ledger nor the signature contains data of the application, except the values that an author has written into an operation, which stay in the ledger with it.

A database on PostgreSQL can also keep the contracts to which its migrations have led, in its [contract store](../../glossary.md#contract-store), for tools such as Prisma Studio. No run needs them. But if your configuration says that every contract must be kept, a run is refused if one of them can't be stored.
