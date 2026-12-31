---
type: Principles
title: "Principles"
description: "What Prisma ORM insists on, and why. Its design rests on a contract between an application and its database, which Prisma ORM enforces. It shows what it will do before it does it, so that you can hand it to an agent, and it can be extended by anybody without the core team. For example: what can be built outside the core isn't built into it, however many applications need it. How the system works is on Overview."
x-belongs-to: /README.md
---

# Principles

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../README.md) leads to all other pages. <!-- recall -->

These are the principles by which Prisma ORM, which connects an application to its database, is designed: we choose between possible designs by them, and you can hold us to them. They follow from what Prisma ORM is for, and from one idea: a contract binds your application and its database, and Prisma ORM enforces it. The principles are the standard for everything that the core team maintains, whoever has written it. If we ever contradict one of them, call us out.

The *[contract](glossary.md#contract)* lists what your application depends on: tables, columns, and special features of the database. The database must provide all of this, and your application may use nothing else.

Prisma ORM is designed for software agents first, and then for the people who work with them. And it is an open framework, on which others build without waiting for us. So it has to behave in the same way every time, verify before it touches data, and say what it does in a form that programs can read. Only then can you hand it to an agent without watching every step. Working with it should be a pleasure, whether you write code yourself or review what an agent has written. Nothing that others want to build may depend on us alone. Prisma ORM must run wherever your application runs. And because both JavaScript and the needs of the people who use it keep changing, it has to be looked after over time.

The examples are about an application that stores its users. The team has just added the field `country` to this model:

```prisma
model User {
  id      Int     @id
  email   String
  country String?
}
```

## Contract-first: a contract binds application and database, and Prisma ORM enforces it

Prisma ORM enforces a contract between your application and its database: the database must provide everything that the contract lists, and your application may use nothing else. The contract lists the tables and columns on which your application depends (on MongoDB, the collections), and the special features that it needs, called *[capabilities](glossary.md#capability)*, for example that a statement can return the rows that it has just written. It is one file, `contract.json`. Prisma ORM *signs* a database with the contract: it records there which contract it has checked the database against. A database that lacks something that the contract asks of it must not be signed. Only `db sign` and the commands that change the schema sign a database. So neither side has to guess what it can rely on.

**Prisma ORM enforces the contract in what it does itself, and this has limits.** It doesn't read a query that you write as SQL text, so only the database notices a wrong name there. It can't keep somebody from changing a table by hand. To find such a change, the command `db verify` compares the tables themselves with the contract. And when your application starts on a database that is signed with another contract, it gets a warning at most. An application must never stop serving its users over a record that Prisma ORM keeps for itself. [Overview](overview.md) shows what happens during a release.

**To learn what your application needs, every part of Prisma ORM reads the contract, and nothing else.** It doesn't read the models, a setting beside the contract, or what it happens to find in a database. With two contracts for the same tables, nobody would know which one counts. Your models are the source from which the contract is made, in the Prisma Schema Language or in TypeScript. An extension that brings tables of its own has its own contract for them.

**Prisma ORM offers your application only what the contract lists.** If a query asks for a field that isn't in the contract, TypeScript refuses it, unless you have written the query as SQL text. The contract also says which values a column accepts, and which tables Prisma ORM may change. If a capability isn't listed, Prisma ORM doesn't offer it, even if the connected database happens to have it. Otherwise your application would come to depend on something that nobody has promised.

**Prisma ORM refuses a query or a migration that was planned for a different contract.** A query has to be planned under your application's contract. A migration (a planned change of the database) doesn't start if the database is signed with another contract than the one from which it was planned.

**A contract is data, and contains no logic.** A value that depends on the time, on the environment or on your application's code has no place in it. The contract has to say the same to everybody who reads it. So a person, an agent or a tool can read it without running the application, and can compare two contracts and see what has changed ([Data contract](subjects/data-contract.md)). It gives no instructions for a migration or a query: it says what has to be there, and not how to get there.

## Prisma ORM writes down what it will do, and does only that

Before Prisma ORM runs a query or changes the schema for you, it writes down exactly what it is going to do, and then it does this and nothing else. What it has written down is called a *plan*. You, or an agent, can read a plan before it runs, and can object. A plan is worth reading only if nothing else happens beside it.

For a change to the schema, Prisma ORM writes a *[migration](glossary.md#migration-noun)*: a few files in your repository, with the operations that change the database. If you add the field `country` to the model for your users, for example, your application needs a column that the database doesn't have, and the migration adds it. Your team can read in these files what the migration does, down to its SQL. Where it is possible, the migration also says how to check before and after an operation that everything is as expected. While you are still trying things out, there is a quicker way. The command `db update` plans a change and runs the plan at once, or only shows it if you add `--dry-run`.

The plan of a query is always exactly one statement, so whoever reads it can judge what it costs, and what happens if it fails. A query for all users in Germany, for example, becomes a plan with a single SQL statement. If one call of the ORM client needs several statements, each has a plan of its own. Your application can look at each plan before it is sent, with *[middleware](glossary.md#middleware)*: functions that you add, and that Prisma ORM calls for every query ([Queries](subjects/queries.md)).

You and your programs can also read afterwards what has been run: changes in a log that the database keeps, and queries through middleware.

A finished plan never changes, so you can rely on what you have read. The migration that your team has reviewed is the one that runs in staging and in production. If middleware wants a different query, it has to make a new plan. And a hash shows whether two plans are the same.

## Explicit over implicit: no hidden queries, no silent fallbacks, no guesses

Prisma ORM makes no hidden round trips for your queries, doesn't silently fall back to another way of getting a result, and doesn't guess. Code must be explicit and unambiguous, never magical. If there are several ways, you choose one in your code, or the *[contract](glossary.md#contract)*, the file that says what the database must provide and your application may use, settles it before anything runs. Hidden queries make an application slow in ways that nobody can foresee, and an agent can't reason about what it can't see.

If you write a statement yourself, Prisma ORM sends this one, and adds no other. You do so in SQL, or with the *[query builder](glossary.md#query-builder)*, which puts a SQL statement together in TypeScript. If your work takes several statements, you write several, for example in a transaction.

If you use the *[ORM client](glossary.md#orm-client)*, you ask for a result, and your call and the contract settle in which way Prisma ORM gets it. One call can need several statements, for example for a new user together with their posts, or for the posts of very many users. None of them is hidden: the way is settled before the first statement runs, and each statement has a plan of its own that your application can look at. Prisma ORM doesn't try something out in the database and then take another way.

For your queries, Prisma ORM uses a special feature of a database only if the contract lists it. Otherwise, the query builder doesn't offer the feature, and the ORM client takes another way, where there is one that was settled beforehand, or refuses the call. MySQL, for example, can't return a row that it has just written, so the contract of an application on MySQL doesn't list this feature. The query builder therefore has no method for it, because it would have to send a second statement that you haven't written. With the ORM client, you have asked for the new user, and not for one particular statement. So you still get the user back, and the client reads the row with a second statement. This is no silent fallback: the contract settles it before the call, and it doesn't depend on whether something has failed.

`migration plan`, the command that writes a planned change to the schema into files, asks you when it can't know whether you have renamed a field or deleted it. If the field `country` is gone from the model for your users and `homeCountry` is new, the old contract and the new one don't show which of the two you mean, and deleting the field would delete every country in it. A loss of data must be something that somebody has decided, and never a side effect.

## Feedback before execution: a mistake is reported at the earliest stage that can find it

Prisma ORM reports a mistake as early as it can: when code is written, when a change is planned, or when it is about to be carried out. A mistake must be found before it does harm, so Prisma ORM doesn't leave it to a later stage if an earlier one can find it. The feedback is fast and targeted. It says what is wrong and how to fix it, and if a change fails, which part of the contract or which extension has caused this. Agents work in short rounds: they try something, read the answer, and try again. The later the answer comes, the more the mistake has already caused.

Your code and your database can each be checked against the contract, without the other. The contract is the file that binds both: it says what the database must provide, and that your application may use nothing else. If you misspell the field `country` as `contry` in a query, TypeScript marks it in the editor, and needs no database for this. The files of a migration can be checked in the pull request, with `migration check`. And `db verify` checks a database without the application. Some mistakes show only in the database, for example that some users have no country when this field becomes required. So a migration checks there before it acts, and not only afterwards ([Migrations](subjects/migrations.md)).

### No warning may give advice that the user can't follow

Prisma ORM gives no warning whose advice you can't follow. Suppose that a hosting company runs your database server, and that a newer version of it would be faster. A warning to upgrade would come back at every start, whatever you do, and would teach you to ignore warnings, also those that matter. If you can deal with a fault in another way, the warning names that way instead.

Prisma ORM still reports every error, because the rule restricts advice, and not information. It also says what it has left out or couldn't check. Otherwise you would take the result for complete.

## Database tools must be safe to delegate: an agent must be able to use them without a person who checks every operation

You must be able to hand Prisma ORM to an agent, without a person who checks every operation. So it must show what it will do before it does it, check its own work afterwards, and ask before it destroys anything. More and more people build applications with agents, and many of them can't judge what an agent does to their database. Traditional tools leave this to whoever runs them, and are only as safe as that person. A tool that is safe to delegate takes on this responsibility itself. It serves people who change a database themselves just as much. An agent only meets the same risks more often.

When you change your models, Prisma ORM works out how the schema has to change, as operations that you can read before they run. Changes to the schema are where safety matters most, because one of them can cost all the data in a table. If you remove `country` from the model, `migration plan` asks before it writes a migration that drops the column with the countries of all users.

If something goes wrong while the schema is changed, the damage is limited. The run stops, and Prisma ORM knows from where the next run has to go on. This is written in the database, in the *[signature](glossary.md#contract-signature)*: it names the *[contract](glossary.md#contract)* against which Prisma ORM has checked the database. The contract is the file that says what the database must provide and your application may use. Not every database can undo what the run has already done. If a migration fails halfway there, the signature names the contract from before this migration, although some of its operations have run. The next run then skips the operations whose checks show that they are done ([Running a migration](subjects/migrations/running.md)).

No message ever suggests resetting the database, and there is no command for it, because an agent does what a message says.

**Prisma ORM asks for consent when a loss of data is planned, and whoever runs the command answers.** `migration plan` asks before it writes a migration that loses data. `db update` plans a change and makes it at once. It asks before a loss of data, unless your team has permitted any loss in this database, and makes most other changes without a question. `db migrate` only runs migrations that were written before, so it doesn't ask again. To consent, you answer the question, or name in the command what may be lost. An agent that runs the command can do this as well as a person, and Prisma ORM doesn't tell the two apart. If a person has to approve, your team sees to this in the review of the migration.

**Your team decides for each database how much may happen without a person.** Prisma ORM can't know which one is production. Development databases are meant to be changed automatically. Staging and production aren't: they are meant to change only under strict guardrails, and with a person's approval.

Your team records its decision in the database, in two rules, and every command that changes the schema refuses what these rules forbid. The *[change policy](glossary.md#change-policy)* says whether the schema may be changed only by migrations, which can be reviewed. The *[data protection policy](glossary.md#data-protection-policy)* says whether data may be lost: never, only with consent, or freely. In the same way, it says whether access to the data may be widened. The code for each database decides which changes widen access: for PostgreSQL only the removal of *row-level security*, with which the database decides who may read or change each row, and for the others none.

Production is treated like any other database until your team has recorded these rules: `db update` can change it without a review. It asks before it loses data or removes row-level security, and whoever runs it can consent, also an agent. The rules stop mistakes, but no deliberate workaround. Whoever runs a command, also an agent, can have it write other rules into the database ([The change policy and the data protection policy](subjects/migrations/policies.md#the-policies-stop-mistakes-and-dont-replace-access-rights)).

**`db migrate` refuses what it recognizes as forbidden by your rules, and runs the rest without asking.** It recognizes a dropped column, for example. If your rules only require consent to a loss of data or to the removal of row-level security, it runs the migration, because your team can review it beforehand.

**Your review has to look for what nobody was asked about.** This is the removal of row-level security, about which `migration plan` doesn't ask, and a loss of data that somebody has added to a migration by hand. Prisma ORM doesn't check that somebody has reviewed a migration. Nor does it read SQL written by hand, or a change of data that somebody has written, so your rules can't recognize what these destroy, and only a review can find it.

## Developer experience must be exceptional: explicit, in your application's terms, with escape hatches, and familiar on every database

Code written with Prisma ORM must say what it means and do what you expect, whether you write it or review it. People still read what agents have done, and answer for it, so they must be able to judge it. A good developer experience is also what brought many people to Prisma, and it matters to us as much as ever.

We hold every part of Prisma ORM that we maintain to four standards: code is explicit, and never magical, it speaks in the terms of your application, a high-level abstraction is never the only way to do something, and what you learn on one database carries over to another. This goes for the contract, migrations and the command line as much as for queries, and also for what authors outside the core team contribute to the parts that we maintain. The standards decide how we choose between possible designs. If you maintain an extension yourself, its design is your decision, and you can apply them, too.

### Prisma ORM must speak in the terms of your application, and the details of storage come second

With Prisma ORM, your code speaks in the terms of your application, and not in those of the database. What your application is about, for example users and the countries in which they live, is its *domain*. So the parts of Prisma ORM with which you work, above all the models and the ORM client, are *domain-first*: they speak of users, fields and relations. You needn't name a table to describe your domain or to query it. Names of tables, types of columns, indexes and foreign keys can all be set, but they come second, and have places of their own.

If a column has another name than its field, you say so once, in the model, and the ORM client uses the name of the field. With the attribute `@map("country_code")`, for example, the column is called `country_code` in the database, and the field is still called `country`. The query builder, with which you write SQL statements in TypeScript, uses the name of the column, because it is made for thinking in tables.

You can read the models to learn what an application is about. A contract, the file that says what the database must provide and your application may use, is always made for one database. But models that describe the application, and not its tables, carry over to another.

### High-level abstractions must have escape hatches

No high-level abstraction in Prisma ORM may be the only way to do something. It always costs something compared to what you would write by hand, and you decide where it is worth that. From the ORM client, you can go down to the query builder, which works from the same *[contract](glossary.md#contract)*, the file that says what the database must provide and your application may use, and from there to SQL that you write as text. If Prisma ORM can't plan a migration, you can write it by hand. And if it doesn't know the type of a column, you can declare the column in the words of the database ([ADR 273](../architecture%20docs/adrs/ADR%20273%20-%20A%20column%20of%20a%20type%20no%20data%20type%20claims%20is%20a%20raw%20column.md)).

You can write a query as SQL text if the query builder lacks something, or wherever SQL is simply clearer. A report that ranks the countries by their number of users, for example, takes a window function, which the query builder doesn't have. The query is still planned under your contract, and *[middleware](glossary.md#middleware)*, the functions that you add and that Prisma ORM calls for every query, still sees it.

Prisma ORM doesn't read SQL text, so a wrong name in it shows only when the statement runs, and middleware can stop the query, but not change it. If you use middleware to keep the data of your customers apart, by adding a condition to each query, SQL text gets past it. Such an application needs a safeguard in the database as well, for example row-level security, with which the database itself decides who may see each row ([Queries](subjects/queries.md#every-plan-passes-your-middleware-and-one-for-another-contract-than-your-applications-is-refused)).

### What you learn on one database must carry over to another

The interface of Prisma ORM is symmetrical across databases: PostgreSQL is the reference, and the others follow its patterns and aim to support everything that it has. So if you have written an application with Prisma ORM on one database, you should be at home on the next. A difference needs one of two reasons. Either the database itself prevents a feature, or another way is more idiomatic there. That an author prefers another name is no reason.

How you write a query differs little between the SQL databases, and more on MongoDB, which stores documents and not rows. The query for the users of one country, for example, is the same on PostgreSQL and on MySQL, except for its beginning. On PostgreSQL, it is `db.orm.public.User`, because a database can have several schemas there, and you have to say which one you mean. On MySQL, it is `db.orm.User`. MongoDB's own ORM client follows the same patterns.

## Prisma ORM is an open framework: the core team must never be the bottleneck

Prisma ORM is an open framework and an open ecosystem: anybody can build on it without waiting for the core team, and anybody can read and change its code. The core team must never be the bottleneck. In earlier versions, it was: Prisma ORM was one tightly coupled system, partly written in Rust. A new feature meant changes in several of its layers, so every fix and every feature depended on a small group of people.

**You can change the code.** It is written in TypeScript, the language of those who use it. It consists of parts that can be exchanged, and it is documented, with the reasons for its design. So you can read it, fix what is broken, and contribute what is missing. A maintainer has to approve your contribution, and judges it by the same principles as our own work.

**You can add to Prisma ORM without asking.** Whatever is added to the common framework is an *[extension](glossary.md#extension)*, a package of its own, also if we have made it: the support for each database, the query builders, the ORM client. The *framework* holds these parts together. It consists of a small *core*, which defines what all of them have in common, and of the tools that go with it, such as the command line. We build our own extensions with the same tools that everybody else has. So others can add a database, a tool or a library without our involvement. They have done so for IndexedDB, the database in the browser, and for CipherStash, with which an application can search encrypted data ([Extensions](subjects/extensions.md)).

## Thin core, fat targets: what can be built outside the core isn't built into it

We keep the core of Prisma ORM, the part that all others share, small and stable, and everything that is particular to a database outside it, in an extension for this database. To work with PostgreSQL, Prisma ORM has to know how PostgreSQL writes a statement, which types its columns can have, and how its tables are changed. All of this is in the extension for PostgreSQL, and MySQL has one of its own. Such an extension is called the *[target](glossary.md#target)* for its database. What PostgreSQL and MySQL have in common because both are SQL databases, for example that a contract describes tables, is written once, in their *[family](glossary.md#family)*, a part that stands between the framework and the targets.

The core defines the contract, which binds an application and its database, and the plan, which says what Prisma ORM is going to do. It brings a query from its plan to its result, and makes sure that the rules that your team has set for a database, for example that no data may be lost, are obeyed. So the core is thin, and the targets are fat. The whole framework, which is the core with the tools around it, such as the command line, contains nothing for one database, for one query language, or for one language in which models are written. Not even what a database can and can't do is written there. Each target declares what its database offers, and Prisma ORM compares this with what your contract asks for.

What can be built outside the core isn't built into it. The question is whether it *can* be, and not how many applications need it. Vector search, for example, is an extension, and would be one if every application used it. We judge the command line by this, too: it has no service that tries out a migration before a deploy, because an extension can provide one ([ADR 365](../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)). We are strict about this because others build on the core. They can do so only if it doesn't change beneath them, and if they needn't change it themselves ([ADR 005](../architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md)).

## The framework defines the interfaces, and the code for each database implements them

It is the framework's job to define interfaces and classes for what differs between databases, and the extension that supports a database, its *[target](glossary.md#target)*, implements them. We call such an interface or class an *affordance*, and what a target puts into it are its *specifics*. PostgreSQL, for example, writes the name of a table as `"User"`, and MySQL as `` `User` ``. The framework doesn't decide between the two. It asks the target of your application's database for the finished statement.

If you write a target, you needn't invent a design. You implement what is asked for, and the result has the structure that we intend.

The framework never asks which database it is working with, never has a field that only one database needs, and never does a target's work for it. An `if (database === 'postgres')` would often be quicker to write. But then, the framework would have to be changed for each new database, and whoever adds one would depend on us. An affordance is made only where databases really differ. What only one database will ever need stays in its target ([Databases](subjects/databases.md)).

### Familiar with one target, fluent in another: whoever knows the code for one database can read that for any other

If you know the code for one database, its *[target](glossary.md#target)*, you can read that for any other, because all targets implement the same interfaces, which the framework defines. You have to learn what is particular to the other database, and not how the whole is built. Whether a database has everything that the application's contract demands of it, for example, is checked through the same interface for PostgreSQL and for MongoDB. This is what lets the ecosystem grow. A target for CockroachDB, which resembles PostgreSQL, can take over PostgreSQL's and replace only what differs, as MariaDB's does with MySQL's.

## Compose, don't configure: behavior comes from the parts that you add, and not from global flags or modes

To change how Prisma ORM behaves, you add a part to your application. You don't set a global flag, or switch on a magic mode, that changes what code elsewhere does. Suppose that the users of a country are queried often, and you want to keep the result instead of asking the database each time. Then you add the cache, which is *[middleware](glossary.md#middleware)*, a part that Prisma ORM calls for every query, and mark this one query for it. No other query changes.

Your code shows what is in use, and new behavior needs no change in the core. You also choose the parts yourself: you needn't even use the ORM client, and can work with the query builder alone ([ADR 015](../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md)).

## Prisma ORM must fit the modern JavaScript landscape: it must run wherever your JavaScript runs, and change as JavaScript changes

Prisma ORM must run wherever your JavaScript runs, and work with the frameworks and build tools that you already use, today and as they change. Prisma ORM 6 still had a native binary, which was hard to bundle and difficult to run in serverless and edge environments. Now there is none. [Supported platforms](subjects/supported-platforms.md) says which runtimes are supported at present, and which aren't.

Prisma ORM changes as JavaScript changes, always forward and in small steps, and we commit to this. Going forward means that packages are ES modules only, without CommonJS, and that an old version of a runtime is supported only if somebody demonstrably needs it. Small steps mean that there won't be another shift like the one from Prisma ORM 7 to the present version, Prisma ORM 8, which we needed to leave an architecture that we could no longer sustain. From here on, every step is smaller, and in accordance with these principles.

### Your application carries only what it imports

Your application carries only what it imports. A build tool can leave out the rest, because importing a package of Prisma ORM does nothing by itself: nothing registers itself, and nothing is activated behind your back. We choose deliberately what each package exports, give each export a name, and let you import each module alone. We ship ES modules, together with the TypeScript source, because modern build tools and editors work best with these ([Packages and layering](subjects/packages-and-layering.md)).

## We are stewards, not gatekeepers: we look after the foundation, and don't decide what others build on it

The core team looks after the foundation of Prisma ORM, and helps others to build on it. It doesn't decide what they build. We had to be gatekeepers as long as nobody else could change the code. That reason is gone, because anybody can change it now, and build on it without us.

We keep the foundation stable and documented, and give authors the same tools that we use ourselves. We maintain the framework, and the support for each of our first-class databases: PostgreSQL, MySQL, MariaDB, SQLite and MongoDB. If you want to build support for another one, we help.

We decide what we work on ourselves, and our maintainers approve what goes into the code that we maintain. What you build on it is your decision. So where Prisma ORM goes next is up to everybody who contributes to it or extends it.

If you show that you are more capable and more committed than we are, for the support of one database or for something larger, the core team steps aside, and you maintain this part instead of us. Recognizing this is part of looking after the foundation. If you want to take over something that we maintain today, tell us.

## We don't compromise Prisma ORM for Prisma's business

We won't make Prisma ORM worse for anybody to serve our own products. Prisma earns money with hosted products such as Prisma Postgres, and some users worry that the open-source ORM will have to pay for that. We do want our products to take advantage of Prisma ORM, and our business influences what we ourselves work on. But we don't limit what you can build, and never want to. This is why the framework is open. Prisma ORM works in the same way wherever your database is hosted, and you don't need our products for it.

All of Prisma's hosted products build on the same interfaces of Prisma ORM that are available to everybody else, with the same access and no more. This is how we enforce the promise. A service that tries out a migration before a deploy, for example, can come from us or from anybody else, and both use the same interface ([ADR 365](../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)). If one of our products needs an interface that Prisma ORM doesn't have, we add it for everybody.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 005: Thin Core, Fat Targets](../architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md): The core holds contracts, plans, the lifecycle and verification, and no behaviour of one database. What is specific to a database stands in its target and adapter, behind interfaces. Query code asks which capabilities the contract requires, and never which database it runs on. Targets and drivers declare capabilities, adapters don't. Its package names and list of hooks are out of date.

<!-- recall:end -->
