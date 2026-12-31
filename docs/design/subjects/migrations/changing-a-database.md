---
type: Subject Page
title: "Changing a database"
description: "When to change a database with migrations and when with `db update`, and what the choice costs. What `db update` adds and removes, how a developer gets from trying things out to one migration, how a new database is set up, how a migration is undone, which side to correct after drift, and how a database comes back into the migration graph. For example: a small team whose only database holds orders needs migrations. How a database is made to refuse one of the two ways belongs to \"The change policy and the data protection policy\", and what a plan asks to \"Planning a migration\"."
x-belongs-to: /design/subjects/migrations.md
---

# Changing a database

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

You can change the schema of a database with migrations, or directly with `db update`. A *migration* is planned, reviewed, and then run with `db migrate`. `db update` works out what has to change in the live database so that it satisfies your contract, and changes it at once.

**Use migrations if somebody has to control how the schema of this database changes, now or later, and above all what happens to its data.** A review of each migration is one means of this control. Otherwise, `db update` is quicker, for example on your own database while a model is still changing every hour. It has a price. There is nothing to run on the next database, and the data changes that your migrations contain aren't made. And unless you plan a migration to the result in the end, `db migrate` can refuse this database.

If a command has already refused for this reason, go to [the way back for `migration plan`](#if-migration-plan-refuses-to-start-tell-it-from-which-contract-to-plan) or [for `db migrate`](#if-the-contract-in-a-databases-signature-is-in-none-of-your-migrations-the-database-needs-no-reset). Neither needs a reset.

The example is the application of [Planning a migration](planning.md), which sends parcels to its users. Its author has changed the models. `User.name` is now called `fullName`, the model `Coupon` is gone, and the weight of a parcel, a text in kilograms before, is a whole number of grams. The old contract is called F, the new one G. Before planning a migration, the author tries G on their own database.

## Use migrations if you have to control what happens to a database and its data, and otherwise `db update`

Decide by whether you have to control what happens to the schema and the data of a database, and not by what it is called or by how many people use it. This is so even if you work alone, with nobody to review your changes. A small team whose only database holds orders needs migrations. Ten people who share a test database can use `db update`. If several people develop on a database whose data they want to keep, `db update` can still be right, because it asks before it loses something.

The operations of a migration can be reviewed, because they stand in the repository before they run. A team can also correct them, and try them on a copy of the data. And a migration can say what happens to the data, for example how kilograms become grams.

`db update` writes no such file, so nobody else reviews what it plans, and there is no place in which to write a conversion. So on the author's own database, the weights are converted wrongly. That doesn't matter for test data, but in production, it would.

`db update` runs on every database that allows it, also on production. The commands don't make the decision for you, so a team should [record in production](policies.md) that only migrations may change it.

Policies and error messages call the two ways `migrate` and `reconcile`. `migrate` means to run migrations, which `db migrate` does, and a deploy with Prisma Composer, our deployment tool. `reconcile` means to make the schema satisfy the contract directly. This is what `db update` does, and `db init`, which only adds to a schema. `db sign` belongs to it, too. It changes no table, and only records that the database satisfies the contract. There is no third way.

Only an extension's own migrations change its tables, whichever command you run ([Contract spaces](contract-spaces.md)).

## `db update` plans to drop tables that the contract doesn't list, although a database may have them

`db update` compares the live schema with the contract of your present models, and plans the operations that make it satisfy this contract. It adds what is missing, changes what is there, for example the type of a column, and drops columns and tables that the contract doesn't list, apart from the tables listed below. If somebody has dropped the column `trackingCode` by hand, it adds the column again, without the old values.

`db update` can also drop a table that somebody has created by hand. [`db verify` doesn't fail because of such a table](verifying.md#a-database-may-have-more-than-its-contract-lists), because a database may have more than its contract lists, and still satisfy it. `db update` goes further, but asks first. If the [policies of the database](policies.md) permit every loss, it doesn't ask, and if they forbid losses, it refuses. It leaves alone:

- the tables of the extensions of Prisma ORM that your project uses, and Prisma ORM's own tables
- tables that your contract declares as managed by somebody else, by their *control policy*
- on PostgreSQL, whatever is in a schema that neither your present contract nor the one in the signature lists
- on PostgreSQL, tables that an extension of the database itself has created, such as `spatial_ref_sys` of PostGIS, unless a contract lists them

`db update` renames a table or a column if only its `@@map` or `@map` has changed, as `migration plan` does, provided that the old contract is in the repository and the database isn't MySQL or MariaDB. Otherwise, it plans to drop the old table or column and to create a new one, and asks about the loss. For a model or field with another name, use `--rename`, where the database supports it.

If you want an earlier state back, put the models back, run `contract emit`, and then `db update`. There is no command to start again from nothing. If a migration or a ref names this state, `db update --to` goes there directly. What was dropped on the way doesn't come back.

## After trying things out with `db update`, plan one migration

Plan one migration when your models are right, however often you have tried them out with `db update` before. While you work on a model, no step needs a migration. You change the model, run `contract emit` and `db update`, look at the result, and change it again. This is the migration that the author plans in the end:

```bash
prisma migration plan --advance-ref production --name tidy-parcels \
  --rename User.name:User.fullName --delete Coupon --convert Parcel.weight
```

The migration starts at the contract that the ref `production` names, and not at the author's last attempt. So the team reviews one migration, and none of the attempts. The author's own database satisfies G already. G is now the contract to which a migration leads, so `db migrate` works there from now on.

The migration doesn't correct the data in the author's own database, because it never runs there. It converts the weights correctly wherever it runs, but in this database, `db update` has already converted them without the author's code, and a parcel of `2` kilograms weighs two grams. In the same way, `db update` leaves out the data changes of all earlier migrations. The tables look right, and only the data shows it.

If the author plans no migration, `db migrate` refuses to change their database, because no migration starts or ends at the contract in its signature. `db sign` can lead to this, too, because it signs the database with whatever contract this satisfies.

Normally, don't use `db update` on a database that `db migrate` has to change later. There are three exceptions:

- the database on which you develop, because you plan the migration in the end
- a database whose schema has [drifted](#if-the-schema-has-drifted-correct-the-contract-or-the-database), to bring back what is missing
- a database [outside the migration graph](#if-the-contract-in-a-databases-signature-is-in-none-of-your-migrations-the-database-needs-no-reset), to bring it to the contract that it should have

## Set up a new database with `db init` if you will change it with `db update`, and otherwise with migrations

**If you will change a new database with `db update`,** like your own or one that a team shares for development, `db init` creates the schema. It only adds, and fails if anything else is needed, or if the application's signature names another contract. You can still go over to migrations later, because the first `migration plan` also [writes the one that leads to this contract](planning.md#once-a-project-has-migrations-migration-plan-starts-only-from-one-of-their-contracts-or-from-the-empty-contract).

**If migrations will change the new database,** plan the first one from the empty contract before the first deploy. The deploy then builds the database with `db migrate`.

**If the project has migrations already,** `db init` and `db migrate` both create the tables, but only `db migrate` makes the data changes of the migrations on its way. `db init` makes none. So if you need rows that a migration writes, such as a list of countries, use `db migrate`. If that migration changes nothing but data, also pass `--to` with a ref that requires its [data invariant](refs.md).

A database that has tables but no signature is [signed with `db sign`](verifying.md#if-a-database-has-its-tables-already-you-sign-it-with-db-sign).

## To undo a migration that has run, plan a new one back to the earlier contract

Prisma ORM never runs a migration backwards. If you want an earlier contract back, you write a further migration that leads there, and it is reviewed and run like any other. Suppose that `tidy-parcels` has run in production, and the team wants to return from contract G to F. The author puts the old models back, for example with Git, runs `contract emit`, and plans:

```bash
prisma migration plan --advance-ref production --name undo-tidy-parcels
```

The migration starts at G, which the ref `production` names, and ends at F. `migration plan` asks what is to become of `fullName` and `phone`. The author says that `fullName` is to be called `name` again, and consents to the loss of `phone`. The next deploy runs the migration. The migration graph then has a cycle, from F to G and back, and this is allowed.

On PostgreSQL, the command doesn't ask about the weights, because a text can hold every whole number, and nothing is lost. But a parcel of 1,200 grams would then have the text `1200`, which the old application reads as kilograms. The contracts don't say that `tidy-parcels` has turned kilograms into grams. So the author has to add the change back to `migration.ts`. Read all operations with care, because no question warns you of such a mistake.

Data that was dropped doesn't come back. The table `Coupon` is created again, but it is empty.

If a migration changed only data, there is no earlier contract to plan back to, so you write the correction by hand with [`migration new`](planning.md#migration-new-begins-a-migration-that-the-author-writes-by-hand).

## If the schema has drifted, correct the contract or the database

Prisma ORM reports [drift](../../glossary.md#drift), and never corrects it unasked. Drift means that the database no longer provides what the contract says. For example, `db verify` stops a deploy, because the column `trackingCode` is missing in production. Somebody has dropped it by hand. First somebody has to decide whether the column should be gone. You have the same question if an existing database never satisfied its contract in full.

**If the column should be gone,** change the contract. If your project has migrations, plan one for this change, so that every other database gets it, too. In production, the operation is skipped, because the column is gone already. (If production forbids losses, the migration is refused all the same, because it contains an operation that drops a column.) If your project has none, `db sign` records the new contract, as long as the database allows `reconcile`.

**If the column is needed,** bring it back with `db update`. A database that allows only migrations refuses this. There, a migration has to bring the column back, and the author writes it by hand. `migration plan` finds nothing to plan, because the contract is the same and the command doesn't look at the database. The rules allow two kinds of migration for this:

- One that leads to the next contract. When the models change anyway, the author adds the missing column to this migration.
- One that starts and ends at the present contract. Prisma ORM allows such a migration only if it changes data. So it must also contain a change of data, for example one that fills the column again, and it runs only if the ref requires its data invariant.

Databases that still have the column skip the operation that adds it. The column comes back empty. Its old values are gone, unless you have them somewhere else.

If somebody has already done the work of an operation in the database with SQL, the deploy skips this operation, provided that it has a postcheck and the result is the same. If the result differs, for example because the column has another type, the deploy fails. Don't adapt the database by hand then, because no other database would get that. Correct [the migration](migration-files.md#you-can-correct-a-migration-until-it-is-deployed), so that it works for this database and for a new one.

## If `migration plan` refuses to start, tell it from which contract to plan

When `migration plan` refuses to start, it prints your command again with `--from` and the last migration of the project. If the migrations have several ends, it prints one command for each, and you choose the one on which your work is based. If you plan with `--advance-ref production`, as in the example, you have another start already.

Often, `migration plan` has refused because no migration starts or ends at the contract that your ref `db` names, for example after you have tried something out with `db update`. A database that is changed only by migrations never gets there, so a migration from there would be of no use. `migration plan` also refuses if the project has migrations and no ref `db`, and you name no start.

If `db` names an older attempt and not your present contract, the error prints a second command, `db update --advance-ref db`. It brings your development database to the present contract, and writes this into the ref.

## If the contract in a database's signature is in none of your migrations, the database needs no reset

If no migration starts or ends at the contract in a database's signature, `db migrate` refuses the database, and you correct this with new migrations or with `db update`. We say that such a database is outside the *migration graph*. `db migrate` has no way to go from there, and its error is `MIGRATION.SIGNATURE_NOT_IN_GRAPH`. How you make `db migrate` work there again depends on how the database got there:

- **You have tried something out with `db update`,** and nobody has planned the migration yet. If the database is at your present contract, [plan this one migration](#after-trying-things-out-with-db-update-plan-one-migration). It ends at the contract where the database is, so `db migrate` works there again. If the database is still at an older attempt, first bring it to your present contract with `db update`, if its [change policy](policies.md) allows that.
- **The database has run a migration that is gone,** because somebody has deleted it or planned it again. If you can restore it, and no other one has taken its place, that is enough. Otherwise, use `db update` or two migrations, as described below.

If the error speaks of an extension, or of an upgrade of Prisma ORM that has changed the hashes, it says what to do.

Staging, for example, is outside the graph because a migration that it has run was planned again. The branch with `tidy-parcels` was deployed there. Then somebody changed the models once more and planned the migration again. The new `tidy-parcels` ends at another contract, and the old one is gone. But staging has run the old one. The error names the last contract of staging at which a migration still starts or ends, here F.

**If staging allows `db update`,** use it to bring the database to the contract that it should have, the *target contract*:

1. Run `db update --to <target> --dry-run`, and read every operation, above all what is dropped.
2. `db update` makes none of the data changes that the migrations between F and the target contract contain. For each of them, first find out whether staging has had it already. In the example, it has: staging has run the old `tidy-parcels`, so its weights are in grams, and to convert them once more would spoil them. Only if staging hasn't had a change and needs it, make it by hand now, before the old columns are gone. Then look at the dry run again.
3. Run `db update --to <target>`. It asks before it loses data, unless the database permits every loss.

If the ref requires a data invariant that staging's signature doesn't list, `db migrate` still refuses afterwards, until a migration on its path provides it.

**If staging allows only migrations,** a migration has to lead from the contract at which staging is to the target contract. But `migration plan` accepts as a start only a contract at which another migration starts or ends, and there is none for this one any more. So the team needs two migrations. The first leads to staging's contract, and only the second runs on staging:

```mermaid
flowchart LR
  F["F"] -- "the new tidy-parcels" --> T["the target contract"]
  F -- "1. rejoin-staging" --> S["staging's contract"]
  S -- "2. staging runs this" --> T
```

1. *From F to staging's contract.* If you can restore the lost migration, for example from Git, you have this one. Otherwise, take the models as they were at that time, and run `contract emit`. Compare the hash with the one in staging's signature. If they differ, stop, and ask somebody who knows this database. If they agree, run `migration plan --from <F> --name rejoin-staging`, and copy the data changes of the lost migration into it.
2. *From staging's contract to the target contract.* Take the present models again, run `contract emit`, and then `migration plan --from <staging's contract>`. Staging will not run the new `tidy-parcels`. So if that one makes a data change that staging hasn't had, add it here.

Normally, no database runs the first of these two migrations. Staging is past it already, and a new database takes the shortest path, through the new `tidy-parcels`. Look at `migration graph` to see whether this is so. If your two migrations make a shorter path, new databases would take that one, so ask somebody who knows the project before you go on. Then have the two reviewed, and deploy them.

If the error can't name a last contract, stop here, too, and ask somebody who knows the database.

A database outside the graph can always be changed so that `db migrate` runs on it again, because `db update` and new migrations together cover every state in which it can be. So nobody has to reset it, and lose data that no migration needs to lose. No error, document or skill of Prisma ORM advises to reset or drop such a database, and there is no command for that, not even for development databases. An agent would take such a command when it has run out of ideas, and neither the agent nor the command line can tell from a connection whether the data matters. So even a database with unimportant data is moved, and not reset ([ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)).

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

<!-- recall:end -->
