---
type: Subject Page
title: "Contract spaces"
description: "How the application, its extensions and Prisma itself keep their tables in one database without getting in each other's way: what each owns, who changes it, in which order, and what happens when an extension is removed. For example: a deploy doesn't need the package of an extension. What else an extension may contribute belongs to \"Extensions\"."
x-presents: [POS-37017]
x-belongs-to: /design/subjects/migrations.md
---

# Contract spaces

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

A *contract space* is a contract with its migrations, and with a [signature](../../glossary.md#contract-signature) of its own in the database. The application has one, each extension that needs tables or types in the database has one, and so does Prisma ORM itself. In this way, they can all keep their tables in the same database, and an extension can get a new version while the application stays as it is. **On disk, the spaces are apart. They come together only in the database** ([ADR 212](../../../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)).

## Each table has one owner

No table, column or other object belongs to two spaces.[^POS-95021] A command that works on one space leaves alone what another one owns. Without this, `db update` would plan to drop the tables of an extension, because the application's contract doesn't mention them. The planner isn't kept from seeing them, because a foreign key of the application can lead to a table of an extension. It is told who owns each, and plans no change for those of another space.[^POS-95021]

[^POS-95021]: **POS-95021.** Contract spaces must be disjoint: no storage element belongs to two of them, and work on one space must leave alone what another one owns. *Applies to:* The spaces of the application, of extensions and of Prisma itself, in planning, running and verifying, on every target.

What belongs to the database as a whole isn't divided: its [change policy and data protection policy](changing-a-database.md#which-changes-a-database-allows) apply to every space.[^POS-27439]

[^POS-27439]: **POS-27439.** The policies of a database apply to every contract space that a command changes. *Applies to:* Every target. The signature of an extension's contract space carries no policies. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

## An extension is changed only by its own migrations

Whoever writes an extension also writes its migrations, and ships both. An extension can also bring operations of its own, which any migration may contain, the application's included. They follow the same rules as all others: they have checks and a class, and are written to `ops.json` ([ADR 116](../../../architecture%20docs/adrs/ADR%20116%20-%20Extension-aware%20migration%20ops.md)).[^POS-28812]

[^POS-28812]: **POS-28812.** A migration may contain operations that an extension brings, under the same rules as all others. *Applies to:* Every migration, the application's included, and every extension. The operations have checks before and after, a class, and are written to `ops.json`.

`db init` and `db update` run these migrations as well, although they plan the application's change directly. An extension may create functions, for example, which no contract describes, so nobody could plan them from the contract. They refuse a migration with operations that they don't allow, and then `db migrate` has to run it ([Changing a database](changing-a-database.md)).[^POS-25785]

[^POS-25785]: **POS-25785.** The contract space of an extension must be changed only by the migrations that the extension brings, up to its newest contract. *Applies to:* `db migrate`, `db init` and `db update`. The last two do so also if the change policy permits only `reconcile`, but refuse a migration with an operation of a class that they don't allow: `db init` allows only additive ones, and `db update` none of the class `data`, such as data transforms. An extension that ships no migrations, because Prisma changes nothing that it declares, is only signed. *Why:* [Migrations](../migrations.md#an-extension-of-prisma-orm-can-bring-its-own-contract-and-migrations), [Changing a database](changing-a-database.md#the-two-strategies)

The user of an extension never plans for it. So `migration plan`, `migration new`, and every argument that names a contract or a [ref](refs.md), such as `--from` and `--to`, plan and name only what belongs to the application's space.[^POS-79266] For an extension, a run always makes the database satisfy the newest contract that the repository has of it. Of the commands that change or sign a database, only `db sign` also moves refs in the spaces of extensions, one in each space that it signs.

[^POS-79266]: **POS-79266.** Planning a migration and every argument that names a contract or a ref concern only the contract space of the application. *Applies to:* `migration plan`, `migration new`, `migration ref`, `--from`, `--to` and `--advance-ref`. `db sign` is the exception: it moves the ref in each contract space that it signs. *Why:* [Migrations](../migrations.md#an-extension-of-prisma-orm-can-bring-its-own-contract-and-migrations), [Refs](refs.md#refs)

## Extensions come first

A run changes the spaces of the extensions first, in alphabetical order,[^POS-88114] and the application's last.[^POS-71322] The application may build on what an extension provides, and never the other way round. A column can have a type of the extension, and the contract can name one of its models in a foreign key, such as `supabase:auth.AuthUser` ([ADR 226](../../../architecture%20docs/adrs/ADR%20226%20-%20Cross-contract%20foreign-key%20references.md)).

[^POS-88114]: **POS-88114.** The contract spaces of extensions must be changed in alphabetical order. *Applies to:* `db migrate`, `db init` and `db update`, on every target. The space of the application comes after them (POS-71322).
[^POS-71322]: **POS-71322.** The contract spaces of extensions must be changed before that of the application. *Applies to:* `db migrate`, `db init` and `db update`, on every target. The schema of the application may refer to what an extension provides.

## A deploy needs only the repository

`contract emit` and `migration plan` copy the contract and migrations of each extension into the repository. Running and verifying read these copies and never the package.[^POS-37017] So a deploy works where the package isn't installed, and a review shows what an update of the extension will do to the database.

[^POS-37017]: **POS-37017.** Running and verifying the migrations of an extension must work from the files in the repository of the user, without the package of the extension. *Applies to:* Every extension with a contract space, in CI and in production.

An extension also states the hash of its newest contract. If the two don't match, because its author has changed one and forgotten the other, Prisma ORM refuses the extension when a command loads its package, which a deploy doesn't do.[^POS-88416]

[^POS-88416]: **POS-88416.** An extension whose stated hash doesn't match its newest contract must be refused when it is loaded. *Applies to:* Every extension with a contract space.

If the project no longer uses an extension, `contract emit` and `migration plan` remove its copy. They remove only folders that they have written themselves,[^POS-46023] and never one that the user keeps beside them.

[^POS-46023]: **POS-46023.** `contract emit` and `migration plan` must remove the copy of an extension that the project no longer uses, and never a folder that they haven't written themselves. *Applies to:* The folder `migrations/` of every project. The snapshots of the extension's contracts stay.

## If an extension is removed

The signatures in a database match the spaces of the project. If the project drops an extension, the next command that writes signatures removes the one of its space. **Nothing drops what the extension created.** Its tables stay in the database, and `db verify --strict` reports them, until the application declares them in its own contract or drops them with a migration of its own.

A signature is removed only if the project once had the contract that it names.[^POS-31289] Otherwise it may belong to another version of the project that uses the same database, for example during a deploy. `db migrate` and `db sign` then leave it, and `db init` and `db update` refuse.

[^POS-31289]: **POS-31289.** The signatures in a database must match the contract spaces of the project, and only a signature whose contract the project once had may be removed. *Applies to:* Every command that signs, for a space that the project has no more. A signature with an unknown contract may belong to another version of the project, and stays: `db migrate` and `db sign` leave it, and `db init` and `db update` refuse. What the space created in the database stays, too.

## Prisma's own tables

The signatures themselves are in tables, and so are the policies and the [ledger](../../glossary.md#ledger). These tables have a space, too, the *[Prisma contract space](../../glossary.md#prisma-contract-space)*, and a new release may bring them a migration. This space differs from the others ([ADR 339](../../../architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma's%20own%20tables.md)):

- **Its migrations come from the installed release and not from the repository,**[^POS-45879] because the tables have to fit the release that reads them.
- **Every command that changes a database brings this space up to date first,** before it reads a signature or checks a policy.[^POS-29329] So even a command that then refuses can have changed these tables. A command that only reads changes nothing. It reports tables that are still as a release candidate left them, and `db verify` also those of an earlier release.[^POS-29027][^POS-39098]
- **On MongoDB, each collection that a later release adds to this space has a permanent mark,** by which every release after `8.0.1` knows it and leaves it alone. There, Prisma's records are in collections beside those of the application, and a name alone doesn't show whose a collection is. The mark is an optional property `_prisma` at the top level of the `$jsonSchema` in the collection's validator (`$jsonSchema.properties._prisma`), which no document has.[^POS-67559]

[^POS-45879]: **POS-45879.** The migrations for Prisma's own tables must come from the installed release, and never from the repository. *Applies to:* The Prisma contract space, on every target. The migrations of an extension do come from the repository.
[^POS-29329]: **POS-29329.** Every command that changes a database must first bring Prisma's own tables up to date, before it reads the signature of another contract space or checks a policy. *Applies to:* `db init`, `db update`, `db migrate` and `db sign`, on every target, also if the command then refuses. A dry run changes nothing.
[^POS-29027]: **POS-29027.** A command that only reads a database must not change Prisma's own tables. *Applies to:* `db verify`, `migration status`, `migration log` and every dry run, on every target.
[^POS-39098]: **POS-39098.** A command that only reads a database must report if Prisma's own tables are behind. *Applies to:* Every target. `db verify`, `migration status`, `migration log` and every dry run report it if the tables are still as a release candidate left them. If an earlier release left them behind, `db verify` reports it.
[^POS-67559]: **POS-67559.** Each collection that a release adds to a MongoDB database for Prisma's own records must have the optional property `_prisma` at the top level of the `$jsonSchema` in its validator, by which every release after `8.0.1` knows it and leaves it alone. *Applies to:* Every collection that a release after `8.0.1` adds, in every later release and every later change of the validator. Its name begins with `prisma_`, but not with `prisma_swap_`. Every release knows `prisma_signatures`, `prisma_config` and `prisma_ledger` by their names.
