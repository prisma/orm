---
type: Subject Page
title: "Verifying and signing a database"
description: "How `db verify` finds out whether a database satisfies its contract, what to do about each thing that it finds, and how `db sign` signs a database that wasn't built with Prisma ORM. For example: tables that the contract doesn't list are no difference, unless somebody asks for them with `--strict`. How a schema that differs is corrected belongs to \"Changing a database\"."
x-belongs-to: /design/subjects/migrations.md
---

# Verifying and signing a database

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

`db verify` checks whether a database satisfies the contract of your code, and `db sign` records in the database that it does. This record is the [contract signature](../../glossary.md#contract-signature). It says which contract the database was checked against when it was last signed.

A contract binds your application and its database, and Prisma ORM enforces it: the database must have what the contract lists, and the application can use only this in its queries, unless it writes one in raw SQL, whose names Prisma ORM doesn't check. The signature is the database's side of this agreement. `db migrate` starts from the signature, and the application reads it, so it is worth something only if it is true. The commands that change the schema write it, too.

`db verify` only reads. If it has stopped your deploy, it has changed nothing, and its message says what is wrong:

- **The signature** is missing or names another contract. Usually, migrations haven't run there, or not to the end, or the code is older than the database.
- **The schema** differs from the contract, although the signature is right. Usually, somebody has changed the database by hand.
- **The server** lacks a [capability](../../glossary.md#capability) that the contract requires.

[What to do](#if-db-verify-fails-its-message-and-migration-status-show-why) is different for each. `db sign` is no way past such an error. It makes the same comparison, and signs no database that doesn't satisfy the contract. It is mainly for signing a database that wasn't built with Prisma ORM.

The examples come from [Migrations](../migrations.md). There, a team makes the country of its users required, which leads from contract A to contract B. A colleague adds a `Post` model, and contract D has both changes.

## `db verify` compares the database with the contract of the code

`db verify` fails, and so stops a deploy, if the database lacks something that the contract of the code lists, or isn't signed with this contract. (For a table with the control policy `observed`, it [only warns](#db-verify-allows-a-database-to-have-more-than-the-contract-lists).) This is necessary because a signature is right when it is written, and doesn't notice what somebody does to the database afterwards. The application itself only logs a warning, because it must go on serving its users.

In a deploy, `db verify` belongs after `db migrate`, also if that has succeeded. Suppose that the migration from B to D is merged, but nobody has changed the ref `production`, which still names B. The deploy runs `db migrate --to production`. The signature names B already, so there is nothing to run, and the command succeeds. `db verify` takes the contract of the code, which is D, and finds B in the signature. So the deploy stops before the new version of the application meets a database without a `Post` table.

`db verify` also finds what has happened since the last deploy. When `db migrate` has nothing to run, it compares no schema. If somebody has dropped a column by hand in the meantime, only `db verify` notices.

## `db verify` compares the signature first, and then the schema

`db verify` compares the schema only if the signature is right. The signature must exist, and it must name the contract of the code and the capabilities that this contract requires. If one of these is wrong, usually because migrations haven't run or the code is another one, the command stops there. That is why `db verify` in the example reports B instead of D, and says nothing about the missing `Post` table.

If the signature is right, the schema must have everything that the contract lists. This shows what the signature can't: that somebody has changed the database by hand. On a SQL database, the command also asks the server whether it really provides the required capabilities.

`db verify` checks extensions in the same way, if they bring [a contract](contract-spaces.md) for tables of their own. Each has a signature of its own. The extension's signature must also list the [data invariants](../../glossary.md#invariant) that its contract requires, which are the ids of data changes that must have run.

`db verify` doesn't notice that a data change of the application is missing. The application's contract lists no data invariants. The [ref](refs.md) of an environment does, and `db verify` isn't told which ref applies. `db migrate --to production --dry-run` does notice it.

## If `db verify` fails, its message and `migration status` show why

**If the signature names another contract,** run `migration status` first, on an up-to-date main branch. An older checkout doesn't know the newer migrations, and what it advises could take the database back.

| `migration status` shows | It means | What to do |
| --- | --- | --- |
| Migrations that still have to run | The database is behind, or a run has failed there | If a run has failed, [correct the cause](running.md). In the example, change the ref to D. Then run `db migrate` |
| Nothing to run, or only migrations that are newer than your code | Your code is behind the database | Deploy the newer code |
| No way from the database's contract to that of the code | A migration is missing | Plan it with `migration plan`, have it reviewed, and run `db migrate`. For a database that needs no review and permits `reconcile`, `db update` is enough |
| That the database's contract is in no migration | A migration was planned again after it had run, or somebody has used `db update` | [Use new migrations or `db update`](changing-a-database.md#you-can-bring-a-database-back-into-the-migration-graph-without-a-reset), not a reset |

**For everything else,** the message of `db verify` is enough:

| `db verify` reports | It means | What to do |
| --- | --- | --- |
| A schema that differs, such as a dropped column | Somebody has changed it by hand | If the change is to stay, put it into the contract and plan a migration, which skips what is there in this form already. If the contract is right, `db update` brings the column back, but not its data. In a database that allows only migrations, `db update` is refused, and [a migration corrects the schema](changing-a-database.md) |
| No signature | The database was never signed | If it satisfies the contract, run `db sign`. If it doesn't, see [below](#db-sign-signs-a-database-that-has-tables-already). An empty database is built with `db init` or `db migrate` ([Changing a database](changing-a-database.md)) |
| A capability that the server lacks | The server is too old, or the contract requires too much | Upgrade the server, or take the capability out of the contract |
| Another list of required capabilities | The tables and columns in the contract are the same, and only the list has changed. This needs no migration | Run `db sign`, which on a SQL database checks that the server has them, and records the new list. In a database that allows only migrations, it is refused. The next migration that leads to the present contract records the new list, too, and until then each deploy that runs `db verify` stops |
| Other hashes after an upgrade of Prisma ORM | The new release computes them in another way | Follow the instructions for the upgrade |
| Something about an extension | Its migrations haven't run, or the project doesn't know it | See [Contract spaces](contract-spaces.md#if-an-extension-lacks-a-migration-install-a-version-that-has-it) |

A missing capability isn't drift. No change to the tables can give the server a capability that it doesn't have, so the message names no command that would repair it.

## `db verify` allows a database to have more than the contract lists

A database satisfies its contract if everything that the contract lists is there, and it may have more. So a deploy isn't stopped by an index that somebody added by hand to end an outage, or by a table that another program uses. For the same reason, a team can begin with a contract that lists only a part of an existing database, and add the rest later. With `--strict`, additions fail as well, with the exceptions in the table below.

A row-level security policy that the contract doesn't list counts as a difference even without `--strict`, if it is on a table that the contract lists and that nobody else manages. This is the exception, because such a policy can change which rows a query may read or write.

**`db update` plans to drop tables that no contract lists.** It makes the schema satisfy the contract, and asks before it deletes them, unless the [policies](policies.md) of the database decide this. It spares tables in a PostgreSQL schema that neither your present contract nor the one in the signature lists, and tables that belong to an extension of PostgreSQL, such as `spatial_ref_sys` of PostGIS. This matters if you leave tables out of the contract, or share the database with another program ([Changing a database](changing-a-database.md)).

A contract can say that somebody else manages a table, by the table's [control policy](../../../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md). If this is `external`, the table must have what the contract lists, and additions are ignored, also with `--strict`. If it is `observed`, as for tables that a hosting service may change at any time, a difference is only a warning. So a signature says less about such a table.

Some things are never compared, so a success says nothing about them. A contract can't list functions, for example, and a changed expression in an index is noticed only if the contract declares the index with `map:`.

| Option | What is compared | When it is right |
| --- | --- | --- |
| None | The signature, then the schema | In a deploy |
| `--strict` | The same, and additions fail, too, except extensions and roles of PostgreSQL, and extra columns on a table with the control policy `tolerated` | Where no table, column, constraint or index may exist that no contract lists |
| `--schema-only` | Only the schema, also together with `--strict` | When you know that the signature is missing or names another contract |
| `--signature-only` | Only the signature | When you accept that changes by hand go unnoticed |

## `db sign` signs a database only if it satisfies the contract

`db sign` compares the schema with the contract, as `db verify --schema-only` does, and checks that the server provides the required capabilities. If one of the two isn't right, it doesn't sign. So a signature rests on what was checked in this very database, and never on somebody's word. `db init` and `db update` make the same comparison before they sign, and so does `db migrate` at the end of a run. So all commands agree on what it means to satisfy a contract. Only for the contracts on the way does `db migrate` rely on [the checks of the operations](running.md).

There is no option that skips the comparison, not even for a small difference. Every later command goes by the signature, and a false one would mislead them all.

`db sign` leaves the application's tables as they are. If the signature named another contract, `db sign` replaces it and says which one that was. Extensions with contracts of their own are checked one by one. If the database doesn't satisfy one of these contracts, the others are signed all the same, and the command fails.

`db sign` needs a database whose [change policy](policies.md) permits `reconcile`, that is, changes without a migration. A database that records no policy permits this. The production database of the example allows only migrations. So it refuses `db sign`, and gets its signature from `db migrate`. The restriction exists because `db sign` gives a database the signature of whatever contract it satisfies. This can take the database off its migration graph: if no migration starts or ends at this contract, `db migrate` refuses the database afterwards. (The option `--force` overrides the restriction, though not the comparison. It is for upgrades of Prisma ORM whose instructions ask for it.)

## `db sign` signs a database that has tables already

`db sign` signs a database that wasn't built with Prisma ORM, without changing a table. It needs a contract for this. On PostgreSQL, `contract infer` writes the file with your models from the tables, and for other databases, you write the models yourself. The example is the production database from the time before the team used Prisma ORM:

1. On PostgreSQL, `contract infer` reads the schema and writes a *contract source* for it, which is the file with your models.
2. The team reviews this source. What triggers enforce isn't in it, and neither is what only the application knows. The team can leave out tables that the application doesn't need, and the database still satisfies the contract. **But a later `db update` on this database [plans to drop them](#db-verify-allows-a-database-to-have-more-than-the-contract-lists).**
3. `contract emit` writes the contract. `db sign --db <url>` compares the database with it, and signs.
4. The first `db sign` also sets the ref `db`, so the first `migration plan` starts at this contract. The plan then also contains a migration that builds a new, empty database up to it ([Planning a migration](planning.md)). For each further existing database, pass `--no-advance-ref`, or `--advance-ref` with the name of its own [ref](refs.md).

If the database doesn't satisfy the contract, `db sign` reports the differences and doesn't sign. Then either the contract has to be corrected or the database. If the database only lacks something, `db init` adds it and signs. It deletes nothing.

A project that comes from Prisma 7 runs only `contract emit` and `db sign`. It infers nothing, because its `schema.prisma` is the contract source. It repeats the two commands after each migration of Prisma 7, as long as Prisma 7 owns the project's migrations ([From a source to the files](../data-contract/emitting.md)).

Before you switch a database from `db update` to migrations, make sure that the ref `db` names the contract in its signature, because the first plan will start there. If `db update` ran with `--db` or in CI, it didn't set the ref. Then run `db sign --db <url>`, as long as your models still describe this database, and change the models afterwards.

A project that has migrations signs a further existing database with `db sign <contract>`, and names the contract that this database satisfies. If a migration starts or ends there, `db migrate` goes on from it. Otherwise it refuses the database, until you have [used new migrations or `db update`](changing-a-database.md#you-can-bring-a-database-back-into-the-migration-graph-without-a-reset).

## A signature from `db sign` doesn't say that a migration has run

`db sign` never records a data invariant, because this would say that a migration has run, and `db sign` runs none. It looks at the schema, and a change of data doesn't show there. It couldn't find out by looking at the data, either, because a migration may have done something that no check can see.

Signing can take the place of a migration only if the migration changes no data, or if this database doesn't need its data changes. Suppose that a later migration adds an optional column `region` and fills it in from the country. On staging, the query that fills it in fails, and the whole run is undone. A colleague adds the column by hand, sees that the schema is right now, and proposes `db sign`. It would succeed. All regions would be empty, and no record would say so. From then on, `db migrate` would start after this migration, and not run it on staging any more. Only if the change has a data invariant that the ref requires would the next deploy notice, and refuse.

If the data change of a migration has failed, correct its query and run `db migrate`. In the example, this finds that the column is there, skips the operation that adds it, and fills it in.

`db sign` doesn't sign an extension whose contract requires a data invariant that the extension's signature doesn't list, because every later command would reject the signature. `db migrate` has to run the extension's migrations.

A signature says as much as was checked, and no more. That is why a migration can start from it, and why it is worth stopping a deploy for.
