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

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Command line](subjects/command-line.md): How the commands of Prisma ORM are designed, for a person, a script and an agent alike: their names, setting up a project, the config, questions and consent, output, JSON and exit codes. Also how a program does the same work without a command, and what the commands report to Prisma. For example: `--yes` never agrees to a loss of data. Which command to use for a migration belongs to "Migrations", and the form of an error to "Errors".
- [Data contract](subjects/data-contract.md): What the contract between an application and its database binds each of them to, what Prisma ORM refuses or reports if one of them breaks it, how `contract emit` makes the contract from your models and how a database is signed with it, what belongs in a contract, and what a change to it means for the database. For example: a new name for a relation changes nothing in the database, and a new name for a field of a value object does. The keys of the file are on "The contents of contract.json", and how a database is changed so that it satisfies a contract is on "Migrations".
- [Databases](subjects/databases.md): How Prisma ORM works with databases that differ: what the framework and the families do for several databases, and what belongs to one, what a database target consists of, what a family is, how a query finds out what a database can do, and where a difference between databases is written. For example: the adapter writes the SQL, and the framework never asks which database it is working with. How a database differs in one respect, such as its migrations, belongs to the subject of this respect, what somebody has to write to add a database is on "Adding a database", and which versions are supported is on "Supported platforms".
- [Declined features](subjects/declined-features.md): What Prisma ORM will not offer, why, and what to use instead. For example: there is no preview of a deploy without the database, and a dry run with a read-only role takes its place. Read it before you propose a feature, or judge a request for one.
- [Errors](subjects/errors.md): What an error of Prisma ORM tells a person, a program or an agent: the kinds of errors, their fields and codes, what stays the same between versions, what it may advise, when a mistake is found, how the errors of SQL databases arrive, what is a bug, a finding or only a warning, and which data an error can contain. For example: no error advises you to reset a database. Which errors one part has belongs to the page on that part, and how a command prints them to "Command line".
- [Extensions](subjects/extensions.md): How a package adds types, functions, indexes or tables to Prisma ORM, and why an added type works like a built-in one. It follows vector search from the config through the contract and a migration to a query. For example: an extension adds types and functions, and never replaces existing ones. Also when raw SQL, middleware or a function of your own is enough.
- [Migrations](subjects/migrations.md): How changes to a database are planned, reviewed and run with Prisma ORM, and why it is designed this way. For example: a migration that doesn't do what it promises can't change the signature. What a planner may decide, how a run behaves in detail and how the commands are named stand on the pages below.
- [Packages and layering](subjects/packages-and-layering.md): How the code of Prisma ORM is divided so that a new database seldom needs a change to the framework: which code serves all databases and which a single one, what may import what, how the framework calls a family or a target, and where new code goes. For example: the commands and the client never import each other's code. Which packages are published on npm is explained on "Prisma ORM's npm packages", and what the code for one database consists of on "Databases".
- [Queries](subjects/queries.md): The three ways to write a query with Prisma ORM, which are the ORM client, the query builder and raw SQL, what each leaves to you, how a part of one query can be written in another way, and the plan in which all of them end. For example: a query in the builder or in raw SQL is always one statement, while a call of the ORM client can run several. How a plan is run belongs to "Runtime and middleware".
- [Runtime and middleware](subjects/runtime-and-middleware.md): What happens between a call in your application and the database: the steps that every query goes through, reading its rows, and where middleware can check, change, answer or stop it. Also transactions, what middleware learns about their outcome, a broken connection, and the client. For example: middleware alone can't enforce a rule for every query.
- [Supported platforms](subjects/supported-platforms.md): Which versions of Node.js, Bun, TypeScript and the databases Prisma ORM supports, what we promise for other platforms such as Cloudflare Workers, how we choose the versions and when they may change, and what a project has to bring. For example: an older version is added only if users need it, and our tests then run on it, too. How the serverless client behaves belongs to "Runtime and middleware", and how long a release of Prisma ORM is supported to "Versions and support".
- [Types and values](subjects/types-and-values.md): Which type a field can have, how the database stores a value, and as what the application reads it, for numbers, dates, enums, structured data and generated values. For example: a decimal is stored as a numeric column and read as a BigNumber, and a calendar date is read as text. The list of all types is in the reference "Scalar types". What a model or a value object is belongs to "Data contract".

**Design Doc**

- [Prisma 8 — Architecture Overview](../Architecture%20Overview.md): Decides which way packages may depend on each other, and leads to the guiding principles, which stand in Principles. Explains the control plane and the execution plane, the subsystems, how a migration and a query run, and the folders. The raw SQL shown is old.

**Undivided Page**

- [TypeScript and Architecture Patterns](../reference/typescript-patterns.md): It decides how the classes for nodes of a contract or a syntax tree are built: when a node has a `kind` of its own, that it is frozen, and how it is written to JSON and read back. It explains how contributors write TypeScript here, such as generics without defaults, no blind casts, static imports, and mocks in tests. Some examples use packages that no longer exist.

**Pages that aren't binding**

- [Testing Guide](../Testing%20Guide.md): How to write tests in this repository: unit, integration, end-to-end and type tests, shared helpers and fixtures, common mistakes, and tests on MongoDB. It also explains which commands run them, how package coverage is measured, and how CI combines the results. Many examples import from packages that no longer exist.
- [Common Tasks Playbook](../onboarding/Common-Tasks-Playbook.md): Where to begin with a few recurring tasks: adding an SQL operation, dividing a large package, repairing a forbidden import, and updating the list of a package's public API (`api.txt`) when CI says that it differs from the build. Three of the four tasks only name a plan that isn't in the repository any more.
- [Conventions](../onboarding/Conventions.md): Which tools and habits the code of this repository follows, as a short list with links to the rules for agents: pnpm and Turbo, TypeScript patterns, no branching on a target, no barrel files, Arktype for validation, and pathe for paths. The links lead to `.cursor/rules/`, which isn't in the repository. The rules are in `.agents/rules/`.
- [Cursor Cloud Agents](../onboarding/Cursor-Cloud-Agents.md): How Cursor's cloud agents work on this repository: where their environment is configured, how to change it or add a secret, how to start a run, what to check when one fails, and what these agents can't do. It also says which files hold the instructions for each kind of agent.
- [Getting Started](../onboarding/Getting-Started.md): What a new contributor reads first, how to build and test one package, and how to run the example apps, including the one that runs Prisma 7 and Prisma 8 side by side.
- [Testing](../onboarding/Testing.md): Which command runs which tests and measures coverage, which jobs CI runs on a pull request, and why integration tests need a fresh build. For how to write a test, see the Testing Guide. Its list of CI jobs is incomplete: see "PR CI pipeline".
- [Arktype Usage Guidelines](../reference/arktype-usage.md): How to write validation schemas with Arktype in this codebase: tying a schema to a TypeScript type, optional keys, arrays and records, what a transformation does to its input, and how to read errors, also from a schema that another package supplies.
- [Modular Refactoring Patterns](../reference/modular-refactoring-patterns.md): How to divide a large source file into modules in small steps without changing its public API: first pure helpers, then modules by domain, then state, then a thin facade. Two earlier refactorings serve as examples. The packages in its examples no longer exist.
- [Test Import Patterns](../reference/test-import-patterns.md): From where a test imports what it tests: from the source files within its own package, and from the package's exports across packages and in fixtures. It also says what to do with tests when code moves to another package, and why nothing is exported only for tests. The packages and paths in its examples no longer exist.

<!-- recall:end -->
