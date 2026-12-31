---
type: Subject Page
title: "Overview"
description: "What Prisma ORM is, and how it works, from a model to the result of a query: the contract that binds an application and its database, migrations, queries, plans, a release, and the code for each database. For example: TypeScript refuses a query for a column that isn't in the contract, and `db verify` fails if the database lacks one that is. What Prisma ORM insists on, and why, is on Principles."
x-belongs-to: /README.md
---

# Overview

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../README.md) leads to all other pages. <!-- recall -->

Prisma ORM connects a TypeScript application to its database: your application uses Prisma ORM to read and write data, and you use it to change the schema of the database. You describe your data as models, and from these, Prisma ORM knows which tables the database needs, where to find the data for your queries, and which types the results have. It consists of a client, which is part of your application, and of commands, which you run when you develop and deploy it. It works with PostgreSQL, MySQL, MariaDB, SQLite and MongoDB.

Before a query fails, Prisma ORM can tell you that your application and its database don't fit together. If your code asks for a column that isn't in your models, your editor marks it. If the database lacks a column that your application needs, a check in your deploy finds this. Prisma ORM knows what has to be there, because it is written down in a *[contract](glossary.md#contract)* between the two.

## A contract binds your application and its database, and Prisma ORM enforces it

The contract is an agreement between your application and its database: the database must have every table and every column that the contract lists, with the type that is written there, and your application can use only these in its queries. If, for example, the contract lists a table `User` with the columns `id` and `email`, the database must have this table with both columns. Your application can then ask for the email of a user, but not for a phone number. The contract also lists keys and indexes, and the special features that a SQL database must have for your application. On MongoDB, it lists collections instead of tables. The database may have more than the contract lists.

Without a contract, you learn that a column is missing when a query fails, perhaps in production. If a column has another type than your code expects, you may not notice at all.

Prisma ORM enforces the contract on both sides:

- **If the database lacks something,** the command `db verify` fails. You run it in your deploy, which then stops. And when Prisma ORM itself changes the schema, it checks the result, and reports an error if something in the contract is missing.
- **If your application asks for something that isn't in the contract,** TypeScript marks the query as an error while you write it.

Prisma ORM can't prevent every breach. It can't keep somebody from dropping a column by hand. If you write a query as SQL text, nobody checks the names in it before the database does. And Prisma ORM never stops a running application, but at most logs a warning.

## You write models, and `contract emit` makes the contract from them

You write your models in the Prisma Schema Language or in TypeScript. This one describes the users of an application:

```prisma
model User {
  id    Int    @id
  email String
}
```

The command `contract emit` writes the contract into a file in your repository, `contract.json`. So each version of your application comes with the contract that it was built for. The file says which models there are, and which tables and columns belong to them. Here, this is the table `User` with the columns `id` and `email`. The file contains only data, and no code. So any tool can read it without running your application, and can compare two contracts to see what has changed.

Every other part of Prisma ORM reads the contract, and not your models. So there is only one place that says what the database must have ([Data contract](subjects/data-contract.md)).

The special features in the contract are called *[capabilities](glossary.md#capability)*. Not every database has them. One is that an `INSERT` returns the row it has written. For a SQL database, you write a list of the capabilities that your application needs, beside the models. Prisma ORM doesn't use one that isn't on this list. The example leaves the list out.

## A signature in the database says which contract the database was checked against

Prisma ORM *signs* a database when it has checked that the database has everything in the contract, from the tables and columns to the capabilities: it writes into the database which contract this was. This record is the database's side of the agreement, and is called the *[contract signature](glossary.md#contract-signature)*. It names the contract by a hash, and isn't a signature in the sense of cryptography.

A new database is signed when your first migration has created its tables. If a database has its tables already, you sign it with the command `db sign`. This changes no table. It compares the database with the contract, and refuses to sign if something is missing.

Prisma ORM reads the signature to learn which contract a database has, for example before it changes the schema. It needn't work this out from a list of the scripts that have run there.

The signature says what was true when it was written. If somebody changes a table by hand afterwards, it stays the same.

## A migration changes the schema of the database when the contract has changed

A *[migration](glossary.md#migration-noun)* is a change to the database, usually to its schema, that is kept as files in your repository. You need one when your application needs a table or a column that the database doesn't have. For example, it is to store the country of each user. So you add a field to the model, and the question mark says that it can be missing:

```prisma
model User {
  id      Int     @id
  email   String
  country String?
}
```

`contract emit` makes a new contract from this, which lists the column `country`.

The command `migration plan` writes the migration. It compares the new contract with the earlier one, which your repository keeps beside the migrations, and works out what has to be done. Here, this is a single operation, with this SQL:

```sql
ALTER TABLE "public"."User" ADD COLUMN "country" text
```

You review the migration before it runs. Its finished SQL is part of your pull request, and you can correct it. If a change would delete data, for example because you have removed a field, `migration plan` asks you before it writes the migration.

The command `db migrate` runs the migration when you deploy. Each migration says from which contract it starts, and to which it leads. `db migrate` reads the signature, and so finds the migrations that this database still lacks. It refuses to run a migration on a database that is signed with another contract than the one from which the migration starts. The first migration starts from a database that isn't signed yet.

`db migrate` runs exactly the SQL that you have reviewed, and checks its effect where this is possible. Only if all has gone well does it sign the database with the new contract. If something fails, it stops. You correct the cause and run the command again. PostgreSQL and SQLite have undone the whole run by then. The other databases keep what is done, and the second run skips the operations that it finds done ([Running a migration](subjects/migrations/running.md)).

The command `db update` changes a database without a migration, which is quicker while you are trying something out. It compares the tables with the contract, changes them at once, and signs the database. It asks before it deletes data, unless you have permitted this for the database. But nobody reviews what it does, and nothing keeps you from running it on your production database, unless you have ruled this out there ([Migrations](subjects/migrations.md)).

## You query your models, and Prisma ORM writes the statement for the database

Your application asks for data in terms of its models, and Prisma ORM turns this into a statement for the database. This call gets the users of one country:

```ts
const users = await db.orm.public.User.where({ country: 'DE' }).all();
```

`db` is the client, which your application has created from its contract. `orm` means that you query models, and `public` is the PostgreSQL schema that has the table.

Prisma ORM reads from the contract in which table and column the data is stored. So it sends this statement, with `DE` as the value of `$1`:

```sql
SELECT "User"."country" AS "country", "User"."email" AS "email", "User"."id" AS "id"
FROM "public"."User" WHERE "User"."country" = $1
```

The call stays the same if a table or a column has another name than in your models. If the table were called `users`, for example, you would say so in the model, and Prisma ORM would read this name from the contract.

The types of the result come from the contract, too. Each user has a `country`, which is a `string` or `null`, and Prisma ORM converts the values from the database to these types. TypeScript knows them while you write the code. If you write `contry`, your editor marks it as an error, because the contract has no such field.

There are three ways to write a query. The *[ORM client](glossary.md#orm-client)*, which the call above uses, is the one for models. The *[query builder](glossary.md#query-builder)* is for queries that you think of in tables and columns, such as a report, and TypeScript checks the names there, too. And a statement that is clearest in SQL can be written as SQL text, whose names nobody checks beforehand ([Queries](subjects/queries.md)).

## You can look at a migration or a query before it runs

Before Prisma ORM changes the schema or runs a query, it writes down what it is going to do, so that you, or an agent, can look at it. This is called a *plan*. A migration is a plan, which you can read in the pull request before it runs. `db update` makes a plan, too. It runs this plan at once, or only shows it if you add `--dry-run`.

The plan of a query describes the statement that Prisma ORM is going to send. The ORM client makes it while your call runs, and you can see it there with *[middleware](glossary.md#middleware)*. This is code that you add to your application, and that Prisma ORM calls before it sends a statement. It can log the statement, for example, or stop it by throwing an error. It sees every query, in whichever of the three ways you have written it ([Runtime and middleware](subjects/runtime-and-middleware.md)).

The query builder gives you the plan before you run it. `db.toSql(plan)` shows you its SQL, and doesn't even need a database. So an agent that has written such a query can look at the SQL at once, for example in a test.

The plan of a query is always exactly one statement, and Prisma ORM sends no other one behind it. Hidden statements would cost time that nobody expects, and an agent can't take into account what it can't see. Some calls of the ORM client need several statements, for example if you store a new user together with their first posts. Then each has its own plan, and your middleware sees them all.

## Prisma ORM's client is separate from its commands, so your application carries no code for migrations

The commands and the client are two halves of Prisma ORM, and neither uses the other's code. The commands make the contract, change the schema of the database and check it. The client runs the queries of your application. They meet in the contract and the signature, and share the code that both need, for example to read a contract. The half with the commands is called the *control plane*, and the half in your application the *execution plane* ([Packages and layering](subjects/packages-and-layering.md)).

## Prisma ORM only warns if the application and the database have different contracts

During a release that changes the contract, your application and its database have different contracts for a while, and Prisma ORM warns of this, but doesn't stop the application. Your deploy should first run the migrations, and then replace the application. When you release the version that uses `country`, the old version therefore works for a while with a database that is already signed with the new contract.

Prisma ORM compares the two contracts once, when your application first uses its SQL database after it has started. If an instance of the old version starts between the two steps of your deploy, it logs the warning, although nothing is wrong. This is why Prisma ORM only warns: your application must never stop serving its users over a record that Prisma ORM keeps for itself ([ADR 333](../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md)). On MongoDB, it doesn't compare them.

The old version goes on working if the database still has everything that it uses, and if it can still store its data. With `country`, both are the case: the migration has only added a column, and this can stay empty. If the migration had removed a column that the old version uses, every query of the old version that names this column would fail, and so would every one that reads whole users. If the new column needed a value that only the new version supplies, the old version couldn't store users any more.

## `db verify` stops a deploy if the database lacks a table or a column

The command `db verify` compares the tables of a database with the contract, and fails if, for example, a column is missing or has another type. Let your deploy run it after the migrations, and before it starts the new version. If it fails, the deploy stops, and the old version goes on running.

Without `db verify`, the new version can start on a database that lacks something. This happens, for example, if your deploy leaves out the migration that adds `country`. The new version then logs a warning and goes on, and the queries that need the column fail: the one for the users of one country, and every one that reads whole users, because the ORM client asks for every field of the model. A query that selects only the emails still works.

`db verify` also finds a column that somebody has dropped by hand, because it looks at the tables themselves. There is no warning in this case, because the signature still names the contract of your application.

## The code for each database is in a package of its own, and anybody can add one

Everything that is particular to one database is in its *[target](glossary.md#target)*, the code that supports this database. Each target is in a package of its own. It has the types of its database, writes and sends the statements, and knows how a table is changed there. You can see its work in the `SELECT` above. That there are users, and that they have a country, comes from your contract. But the double quotes around `"User"`, and the `$1`, come from the target for PostgreSQL. The one for MySQL would write `` `User` `` and `?` ([Databases](subjects/databases.md)).

The *framework* is what serves every database, and it contains nothing that is particular to one. It consists of a small *core* and of tools. The core defines what a contract and a plan are, brings a query from its plan to its result, and keeps to the rules that you have set for a database, for example that no change to its schema may lose data. The tools, such as the command line, make the contract file, find the migrations that a database lacks, and have the target run and check them one after the other. Where databases differ, the framework calls the target. So a target has a part for the commands and one for the client, and both halves use the core.

Anybody can add support for another database, without changing the framework and without asking us. If it is a SQL database, it can use the ORM client and the query builder that exist for SQL. If it has a query language of its own, like MongoDB, it also needs its own way to write queries. Anybody can write one of these, too. The ORM client and the query builder are themselves packages outside the framework, and use the public interface that is open to everybody.

An *[extension](glossary.md#extension)* is usually a package that adds features to Prisma ORM, such as vector search ([Extensions](subjects/extensions.md)). What can be built outside the core isn't built into it, so that nobody who needs something new has to change the core, or wait for us.

[Principles](principles.md) says what else we insist on, and why.
