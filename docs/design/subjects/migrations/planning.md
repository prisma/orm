---
type: Subject Page
title: "Planning a migration"
description: "How `migration plan` turns the difference between two contracts into a migration: what it plans without a question, what it asks, when existing rows get a temporary value, and what it refuses. How a change of data is written by hand, what an operation class says, and at which contract a migration starts. For example: a table whose `@@map` has changed is renamed without a question. What the written files are belongs to \"The files of a migration\", and how a migration is run to \"Running a migration\"."
x-belongs-to: /design/subjects/migrations.md
---

# Planning a migration

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

`migration plan` writes a migration for you, from the difference between two contracts. A contract lists what the database must have for your application, above all tables and columns.

The example continues that of [Migrations](../migrations.md), some time later. The application still sends parcels to its users. Its contract is now called F, and an author tidies up the models, which gives contract G:

```prisma
// Contract F                     // Contract G
model User {                      model User {
  id      Int    @id                id       Int    @id
  email   String                    email    String
  name    String                    fullName String
  country String                    country  String
}                                   phone    String

                                    @@map("customers")
                                  }

model Parcel {                    model Parcel {
  id           Int     @id          id           Int     @id
  weight       String               weight       Int
  trackingCode String?              trackingCode String?
}                                 }

model Coupon {
  id   Int    @id
  code String
}
```

In F, the weight is a text in kilograms, such as `1.2`. In G, it is a whole number of grams.

What follows describes PostgreSQL, and says where another database differs.

## `migration plan` compares two contracts, and needs no database

When you have changed your models, `migration plan` works out what has to happen in a database that satisfies the old contract, so that it satisfies the new one. Both contracts are files in the repository, so the command connects to no database. The same two contracts, with the same flags and the same answers to its questions, give the same plan, on whichever computer it runs.

`migration plan` treats each change in one of four ways:

- **It plans** what the contracts show and what loses nothing, for example a new model or an optional field.
- **It asks** about whatever would lose data, because the repository has no copy of the data. You answer with a flag such as `--rename` or `--delete`, or write the conversion yourself.
- **It fills in a temporary value** where a new field is required and has no default in the contract, and the existing rows have no value, if there is a safe one. It tells you which, and the value stays until you change it.
- **It refuses** what it can't plan safely, and says why.

In the example, the migration is to start at F, which the [ref](refs.md) `production` names. So the author passes `--advance-ref production`, and the command also points this ref to G. Without the flag, a plan starts at the contract of the development database, which the ref `db` records. Here, that would be wrong, because the author has tried G there already.

## `migration plan` asks only about changes that can lose data

`migration plan` plans most changes without a question. You add a model, an optional field or an index, you give a field another default, or you change its type to one that can take every existing value. Nothing is lost, and nothing is unclear.

`migration plan` normally renames a table if only the `@@map` of its model has changed. In G, `User` has `@@map("customers")`, but it is still called `User`. The *planner*, the part of Prisma ORM that works out the operations, goes by the names in the models and not by those in the database. So it renames the table from `User` to `customers`, with all its rows. The author has written the same name on both sides, so there is nothing to ask. The same goes for a field with another `@map`, or an enum value that is stored differently. But if you move a model to another [namespace](../../glossary.md#namespace), it counts as another model, so say with `--rename` that it is the same one.

The planner can't rename a table that holds several models if only some of them are to move. Then the command asks about the data that would be dropped. A table is also renamed only if Prisma ORM manages it under both contracts. What a contract declares as managed by somebody else, the planner leaves alone. For MySQL and MariaDB, the planner has no renames. There, another `@@map` means that the old table is dropped and a new one created, and the command asks first.

## `--rename` and `--delete` answer the questions of `migration plan` beforehand

You answer the questions of `migration plan` at the prompt, or beforehand with a flag. For example, `--rename` says that something only has another name, and `--delete` that its data may be lost. Such a flag is called a *[statement](../../glossary.md#statement-migration)*. The command writes nothing until every question is answered. If nobody can answer, for example in a script, it fails and prints the flags to choose from.

In G, `User.name` is gone and `User.fullName` is new. The contracts can't say whether that is one field with another name or two different ones, and only the author knows. `--rename User.name:User.fullName` keeps the names of all users. With `--delete Coupon`, the table and its coupons may go.

There is no flag that accepts all losses, because it would also cover those that you haven't noticed. And if you consent to a loss that isn't in the plan, the command fails.

A statement applies to one run. Don't leave it in a script: next time, the old name of a `--rename` no longer exists, and the command fails. Nor does a statement ever become part of the contract. The contract says what the application needs, and not how it came to need it. So nothing has to be removed from the models afterwards ([ADR 348](../../../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line%2C%20not%20in%20the%20contract.md)).

The command doesn't ask about everything. An operation written by hand may lose data, and a migration may remove row-level security. There, the [review has to find it](policies.md#by-default-db-migrate-drops-a-table-without-asking).

## `--convert` and `--backfill` leave a place for your own code

SQL and values never go on the command line, so `--backfill`, and `--convert` for a field, leave a *placeholder* in the file `migration.ts`, and the author replaces it with code. Nobody can be expected to type SQL into a shell, and a value there has no type.

The author passes `--convert Parcel.weight`, because they know a better conversion than the database. The new type of the weight could lose something, so the command asks about it. With `--delete Parcel.weight`, the author would consent to that. The column would stay, and the database would convert the values as well as it can. A parcel of `2` kilograms would then weigh two grams, and at `1.2` the run would stop, because PostgreSQL doesn't read this as a whole number. This is the whole command:

```bash
prisma migration plan --advance-ref production --name tidy_parcels \
  --rename User.name:User.fullName --delete Coupon --convert Parcel.weight
```

The command writes `migration.ts`, a class with a list of `operations` in the order in which they run. All are complete except the conversion, which has the placeholder:

```ts
this.alterColumnType({
  schema: 'public',
  table: 'Parcel',
  column: 'weight',
  type: 'int4',
  using: placeholder('Parcel.weight:convert'),
}),
```

The author replaces the placeholder with one SQL expression, `'round("weight"::numeric * 1000)::integer'`. It has to be a single expression, without a semicolon or a comment. Then the author runs the file with `node`. This writes `ops.json`, the operations that will run in the database.

`--backfill` works in the same way for rows that lack a value. In "Migrations", it left two places for the queries that filled in the missing countries, `check` and `run`. No other statement leaves a placeholder.

A migration isn't finished until every placeholder is filled. Until then, its `ops.json` is an empty list. If the author runs `migration.ts` too early, it fails and names the open place. `db migrate` refuses such a migration, if [`migration.ts` is in the deploy](migration-files.md#a-deploy-needs-the-json-files-and-can-leave-out-migrationts).

## `migration plan` can fill a new required field in existing rows

On PostgreSQL, SQLite and MongoDB, `migration plan` fills in a safe value, such as an empty text or `0`, if there is one and the field has no default in the contract. The value stays in the rows until you change it. The command doesn't guess what the right one would be, and says which one it has taken. It also names the statement that leaves a place for a better one. For the field `phone` in G, this is `--backfill User.phone`. In the example, an empty text will do, because the application asks for the number with the next order. It is no default: new rows have to bring a value of their own.

`migration plan` can't do this for every required field:

| The field | What happens without `--backfill` |
| --- | --- |
| Is new, and there is no safe value. It is unique, for example, or part of a key, or an enum | On PostgreSQL and SQLite, the operation runs only while the table is empty. On MongoDB, the command warns, and the run stops if the existing documents don't fit |
| Was optional before, like `country` in "Migrations" | The run stops if a row has no value |
| Is inside a [value object](../../glossary.md#value-object), new or optional before | On PostgreSQL and SQLite, `migration plan` refuses |

No message of Prisma ORM advises a default in the contract instead, because all rows of a unique field would get the same value, and rows that hold `NULL` would keep it.

## `migration plan` refuses a change that could mix up two models' rows

`migration plan` refuses to let two models swap their tables, because each table could be left with the rows of the other model. The contracts do say exactly what is meant. Suppose that `User` were to be stored in the table `Parcel`, and `Parcel` in the table `User`. Both tables exist already. If the planner took them for the ones that the new contract asks for, each would stay in place and hold the rows of the other model, and nobody would have been asked.

The message says how to get there after all, with two migrations. In the first, both tables get names that nothing uses. Run it, and then plan the second one, which gives them their final names. You need two migrations, too, if you remove a model and another one is to get its table name.

The planner refuses for the same reason if two enum values would become one, because nobody could tell their rows apart any more. And if several models are stored in one table, it refuses a `--rename` of one of them that would move the rows of the others along.

On MongoDB, the planner also refuses a plan in which one operation writes what another one reads, and advises two migrations here, too. A migration has no transaction there. If it stops halfway and is run again, an operation could read what another one has already changed.

The planner also refuses a statement that it doesn't support on this database, such as `--convert` on MySQL. The author then writes the change by hand.

## With `migration new`, you write a migration by hand

`migration new` writes the same files with an empty list of operations, for a change that the planner doesn't plan, such as splitting a table, or that no contract shows.

A migration that changes only data has the same contract on both sides, which the author names with `--from`. It must contain a change of data. In "Migrations", the team turns the names of countries into codes. No model changes, so `migration plan` finds no difference, and the author writes this operation by hand:

```ts
this.dataTransform(this.endContract, 'Turn country names into codes', {
  invariantId: 'country-codes',
  check: () => /* the users whose country isn't a code yet */,
  run: () => /* write the code for these users */,
}),
```

`check` finds the rows that still have to be changed, and `run` changes them. Without `check`, the change is made each time that the migration is run. SQLite, MySQL and MariaDB have no `dataTransform` with a `check`. [Running a migration](running.md#db-migrate-takes-a-lock-against-a-second-run-except-on-mongodb) says how you write a change of data there.

`invariantId` gives the change an id, its *[data invariant](../../glossary.md#invariant)*. A database can satisfy the right contract and still lack this change, because the contract doesn't describe the data. With the id, a [ref can require the change](refs.md#you-add-the-required-data-changes-and-policies-to-a-ref-yourself).

- **If the contract stays the same,** a deploy runs the migration only if the ref requires the id. Otherwise, it finds the database at the right contract already.
- **If the contract changes, too,** another branch may lead to the same contract without this migration. With the id in the ref, a deploy takes the way with the change, or refuses if there is none ([ADR 208](../../../architecture%20docs/adrs/ADR%20208%20-%20Invariant-aware%20migration%20routing.md)).

Whatever the author writes has to be right on every database that is at this contract, and not only on their own. The rows in them differ.

## An operation's class says whether it can lose data

The *class* of an operation, such as `destructive`, means the same on every database, so a reviewer, a check in CI and the [policy of a database](policies.md) can go by it:

| Class | What it does | In `tidy_parcels` |
| --- | --- | --- |
| `additive` | Adds something, and leaves the rest as it is | Adds the column `phone` |
| `widening` | Changes something without losing data, or fails | Renames the table to `customers` |
| `destructive` | Can lose rows or values | Drops the table `Coupon` |
| `data` | Runs what its author wrote | Converts the weights |

To forbid `NULL` in a column is `widening`, too. It fails at the first `NULL`, and loses nothing.

If the planner has set the class, you can rely on `additive`, `widening` and `destructive`. Read an operation of the class `data`, because the author's own code may lose something. Do the same with raw SQL, whatever class its author has given it.

The class is about data only. An operation that disables row-level security is `widening`, although afterwards more people may be able to read the rows.

## `migration plan` starts only from the contract of another migration

`migration plan` can start from each contract at which another migration starts or ends, and from the *empty contract*, which stands for an empty database. Once the project has migrations, it refuses any other, because a migration from there could never run in a database that is changed only by migrations. Such a database is always at one of these contracts.

`--from` names the start, and `--advance-ref` takes the contract in the given ref. The migration ends at the present contract, unless `--to` names another. With `--to <migration>^`, it leads back to the contract from which that migration started.

Without either flag, the ref `db` decides:

| Your project | What a plan does |
| --- | --- |
| Has migrations, and `db` names a contract in their graph | Starts there |
| Has migrations, and `db` names another contract | [Refuses](changing-a-database.md#if-migration-plan-refuses-to-start-name-its-start-with---from) |
| Has migrations, but no `db` | Refuses, until you name a start |
| Has no migrations, but a `db` | Writes one from the empty contract to that of `db`, and another from there to the present one, if they differ |
| Has neither | Starts at the empty contract |

A project that began with `db update` changes to migrations in this way. The migration from the empty contract is often called a baseline, but it is a migration like any other. `migration new` doesn't write it, and refuses here unless you pass `--from @empty`.

In a project that has migrations, `migration new` starts by the same rules. If another migration already leads on from the contract in `db`, the plan forks the graph. `migration plan` then goes on, and warns you (`MIGRATION.PLAN_ORIGIN_FORKS`). With `--from`, you name another start.

No command guesses a start or a target contract from the shape of the graph, in which no contract is the main one and no path is the official history. The graph may have branches, cycles and gaps, though [`migration check`](previewing.md#migration-check-finds-faults-in-the-files-without-a-database) reports a gap as a fault. Start and target contract come from a ref, from the present contract, from the signature or from a flag.

A message that advises a plan to the present contract names the contract at which the existing migrations end, and if there are several, you choose. If the project has no migrations and the database no signature, the message offers a plan from the empty contract only as one possibility. The database may have tables already, and is then [signed first](verifying.md#db-sign-signs-a-database-that-has-tables-already).

## `db init` and `db update` plan from the live database

`db init` and `db update` plan by the same rules as `migration plan`, with the same planner. They give it the schema of the live database in place of the first contract, so what they plan depends on this database. `db init` runs only operations that add something.

In `db update`, a statement means the same as in `migration plan`. But there is no file for the author's code. So it refuses `--backfill`, and it accepts `--convert` only for a [variant](../../glossary.md#variant), which needs no code. Where `migration plan` demands a `--backfill` in a value object, `db update` fills in a temporary value, or refuses if there is none. `db update` also asks before it removes row-level security, because no review follows. Whether it asks at all [depends on the database](policies.md).
