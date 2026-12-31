---
type: Subject Page
title: "Migrations"
description: "How changes to a database are planned, reviewed and run with Prisma ORM, and why it is designed this way. For example: a migration that doesn't do what it promises can't change the signature. What a planner may decide, how a run behaves in detail and how the commands are named stand on the pages below."
x-presents: [POS-43362]
x-belongs-to: /design/overview.md
---

# Migrations

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

A migration is a versioned change to a database, usually to its schema. Its files are kept in the repository with the application's code, and the same change is made in each of the application's databases: a developer's own, staging, production.

With migrations, a team controls how the schema of its databases changes, and what happens to the data in the process. Prisma ORM has two main commands for this. `migration plan` writes the migration, as a list of operations that the team can read and correct before anything runs. `db migrate` runs exactly these operations, and checks before and after each one that the database is as expected. Then it records in the database that the new schema is in place. The next time, it reads this record to find out which migrations the database still needs.

This page follows one change from the code to production. An application stores the country of its users, if they have given one:

```prisma
model User {
  id      Int     @id
  email   String
  country String?
}
```

The team now sends parcels to its users and needs the country of every one, so it makes the field required: `country String`. In the code, only a question mark is gone. But production has users without a country, and somebody has to decide which one they get.

## A contract lists what the database must have

The *contract* is an agreement between the application and its database: the database must have the tables, columns, indexes and so on that the contract lists, or on MongoDB the collections, and the application can use only these in its queries, unless it writes one in raw SQL, whose names Prisma ORM doesn't check. Users write models, in the Prisma Schema Language or in TypeScript, and from these, Prisma ORM emits the contract as the file `contract.json`. It contains only data and no code, so every tool can read it and compare it with another.[^POS-84006] It also lists the *capabilities* that the database and the connection must provide for the application ([Data contract](data-contract.md)).

[^POS-84006]: **POS-84006.** A contract must contain only data and no executable logic. *Scope:* Every contract. *Explained in:* [Principles](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract: The contract is data, and contains no code](data-contract.md#the-contract-is-data-and-contains-no-code), [Data contract: The client reads the contract at run time, without generated code](data-contract.md#the-client-reads-the-contract-at-run-time-without-generated-code), [Emitting the contract](data-contract/emitting.md#a-contract-source-in-typescript-must-always-give-the-same-contract), [Types and values](types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client), [Generated values](types-and-values/generated-values.md#the-client-doesnt-start-if-a-generator-is-missing)

If anything changes in the schema that a contract lists, the result is a new contract. Prisma ORM tells contracts apart by their *storage hash*, which it computes from this schema. On this page, the contract with the optional country is called A, and the one with the required country B.

A database *satisfies* a contract if its schema has everything that the contract lists, in the form that is written there. It may have more. If somebody has added an index by hand to end an outage, production still satisfies A. It doesn't satisfy B, because its `country` column allows `NULL`, which is how a missing country is stored.

## A migration names the contracts before and after it

The contract from which a migration starts is its *`from`-contract*, and the one to which it leads is its *`to`-contract*. The migration for the country has A as its `from`-contract and B as its `to`-contract. It also contains the *operations* that make the difference, such as adding a column or filling it with data.

A migration is written only for databases that satisfy its `from`-contract. The first migration of a new project is written for a database with nothing in it. Prisma ORM calls this starting point the *empty contract*.

A migration never runs backwards.[^POS-97708] If the team wants the country to be optional again, it plans another migration, with B as its `from`-contract and A as its `to`-contract. That one is reviewed and run like any other.

[^POS-97708]: **POS-97708.** `db migrate` must never run a migration backwards. *Scope:* Every migration on every target. To go back to an earlier contract, a further migration that leads there is planned and run. *Explained in:* [Glossary](../glossary.md#migrate-verb)

## `migration plan` compares two contracts and writes the migration

`migration plan` compares the contract from which the migration is to start with the new one, and works out the operations that lead to the new schema. Both contracts are files in the repository, so it connects to no database.[^POS-74183] Other tools often need a *shadow database*: a temporary one in which they run all earlier migrations, to find out which schema these produce. Prisma ORM needs none, because the contract already lists what that schema has ([ADR 364](../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)).[^POS-46342]

[^POS-74183]: **POS-74183.** `migration plan` and `migration check` must work from files alone, and never connect to a database. *Scope:* Every target. *Explained in:* [ADR 218](../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md), [ADR 364](../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
[^POS-46342]: **POS-46342.** No part of Prisma ORM may create, manage or connect to a shadow database, a temporary second database in which migrations are tried out. *Scope:* Every command, and the planning, checking and running of migrations on every target. A service that tries out migrations before a deploy, which an extension or the support for a database may provide, decides itself in which database it does so. Users may also run `db migrate` against a copy of a database that they have made themselves. *Explained in:* [ADR 364](../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md), [ADR 365](../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)

Two contracts don't always show what the author meant. If the field `name` is gone and `fullName` is new, `name` was either renamed, or deleted with everything in it. `migration plan` doesn't guess. It asks, or the author says so in advance with a *statement*, a flag such as `--rename User.name:User.fullName`.[^POS-58516] It plans to delete data only if the author agrees, because the repository has no copy of the data.[^POS-70927]

[^POS-58516]: **POS-58516.** If a change between two contracts could mean several things, the user must say which on the command line, and never in the contract. *Scope:* Every contract source, on every target. In a terminal, the command asks, and the answer counts like the flag. `db update` doesn't ask about a loss of data that the database permits (POS-53894), and then plans a drop and a create if no statement says otherwise. On MongoDB, a model that neither its name nor a statement pairs is taken for the one that had the same collection. *Explained in:* [Glossary](../glossary.md#statement-migration), [Principles](../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Data contract: The contract is data, and contains no code](data-contract.md#the-contract-is-data-and-contains-no-code), [Data contract: If the storage hash stays the same, no table has to change](data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change), [The change policy and the data protection policy](migrations/policies.md#by-default-db-migrate-drops-a-table-without-asking)
[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Scope:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. The command doesn't ask about operations that `accessWidening` covers, because the migration can be reviewed before it runs. *Explained in:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

For the country, the two contracts show that the column must no longer allow `NULL`. They don't show which country the existing users should have. The author knows where to find it: every user has a billing address. So the author asks for a *backfill*, an operation that fills the column first:

```bash
prisma migration plan --advance-ref production --name require_country --backfill User.country
```

`production` is a *ref*, a small file in the repository that says which contract the production database should satisfy.[^POS-24573] So far it names A, so the migration is planned from A. With `--advance-ref`, the command also changes the ref to B, the new contract.[^POS-51225]

[^POS-24573]: **POS-24573.** A ref for an environment must say what its database should have: the contract, the data invariants and the policies. *Scope:* Every ref of the application except `db`. `db init`, `db update`, `db migrate` and `db sign`, for example with `--advance-ref production`, write the contract with which they signed the database into the `hash` of a ref, and leave its invariants and policies, which go on saying what the database should have. *Explained in:* [Glossary: Change Policy](../glossary.md#change-policy), [Glossary: Ref (Contract Ref)](../glossary.md#ref-contract-ref)
[^POS-51225]: **POS-51225.** With `--advance-ref <ref>`, `migration plan` must start at the contract of the ref, write the migration, and point the ref to the contract at which it ends, as one act. *Scope:* The refs of environments. Without the flag, `migration plan` moves no ref.

The command writes the operations into a TypeScript file, `migration.ts`:

```ts
this.dataTransform(this.endContract, 'Fill User.country', {
  check: () => placeholder('User.country:check'),
  run: () => placeholder('User.country:run'),
}),
this.setNotNull({ schema: 'public', table: 'User', column: 'country' }),
```

The author replaces the two placeholders with queries. `check` looks for users who still have no country, and `run` fills it in from the billing address. [Planning a migration](migrations/planning.md) says what else a plan decides by itself, what it asks and what it refuses, and [The planner and the runner](migrations/planner-and-runner.md) which part of Prisma ORM does what.

## The team reviews exactly the operations that will run

The operations that will run stand in the file `ops.json` as finished SQL, or on MongoDB as finished commands. The author writes this file by running `migration.ts` when the queries are complete. `db migrate` runs the operations in `ops.json` and no others.[^POS-52617] So the reviewers of the pull request see the query that will fill in the countries in production, and can ask what happens to a user with two addresses.

[^POS-52617]: **POS-52617.** What `db migrate` runs against the database must come from `ops.json` alone. *Scope:* Every migration on every target. `migration.ts` is evaluated only before the run, for the comparison in POS-99938. *Explained in:* [Structures that recur in the code](packages-and-layering/recurring-structures.md#opsjson-and-contractjson-are-authoritative-and-not-the-objects-in-memory)

The TypeScript file alone couldn't show them that, because its result can depend on installed packages or on the day.

`db migrate` refuses a migration whose files don't agree. A hash in `migration.json`, the *migration hash*, shows whether somebody has edited `ops.json` by hand.[^POS-33344] If `migration.ts` is there, `db migrate` also evaluates it, only to compare the result with `ops.json`.[^POS-99938] So it notices a change that never reached `ops.json`. It also refuses if the file gives another result now than on the day of the review, whatever the cause, because the file and the operations that run have to agree ([The files of a migration](migrations/migration-files.md)).

[^POS-33344]: **POS-33344.** `db migrate` must refuse a migration whose content does not match the hash that it carries. *Scope:* Every migration on every target, before the run changes anything but Prisma's own tables, which are brought up to date first.
[^POS-99938]: **POS-99938.** If `migration.ts` is there, `db migrate` must evaluate it before the run, and refuse if what it emits differs from `ops.json`. *Scope:* Every migration with this file. A deploy can leave it out, and nothing of it is ever run against the database (POS-52617).

No command plans a migration and runs it at once, so there is always time for a review.[^POS-92159]

[^POS-92159]: **POS-92159.** No command may plan a migration and run it in one step, as `migrate dev` does in Prisma 7. *Scope:* Every command of Prisma 8. `migration plan` and `migration new` write a migration, and `db migrate` runs it.

## The signature says which contract a database was checked against

The *contract signature* names the contract against which the database was checked when it was last signed, and `db migrate` updates it after each migration. It is stored in the database itself, so whoever connects can read it there. The signature of production names A.

Many other tools go by a list of the scripts that have run in a database. Such a list doesn't say which schema the scripts have produced, or whether it is the one that the code needs. Prisma ORM also keeps a log of what has changed the database, the *ledger*, but only for information. To find out which migrations of the application to run, it reads the signature and never the ledger.[^POS-84180]

[^POS-84180]: **POS-84180.** Commands must find out from the contract signature where a database is, and never from the ledger, which is a log of how it got there. *Scope:* Finding a path and running migrations, on every target. The ledger may explain an error, and show in `migration status` and `migration log` which migrations ran. The exception is the Prisma contract space, where a release may read the ledger if it meets a database that a later release has already changed. *Explained in:* [Glossary](../glossary.md#ledger)

If somebody changes the schema by hand, for example drops a column, the database may no longer satisfy the contract in its signature. This is a form of *drift*. `db verify` finds it by comparing the schema with the contract.

An application that is running reads the signature, too. While a new version is being released, its contract and the one in the signature can differ for a while. The application then logs a warning and goes on, because it must never stop serving its users over a record that Prisma ORM keeps for itself ([Runtime and middleware](runtime-and-middleware.md)).

## `db migrate` runs the migrations that a database still needs

When the pull request is merged, the deploy runs this command:

```bash
prisma db migrate --to production
```

The ref `production` now names B, and the signature in the database still names A. So `db migrate` looks for a migration whose `from`-contract is A. If that one doesn't have B as its `to`-contract, it looks for another that continues from there, and so on. The contracts and migrations of a project thus form a graph, the *migration graph*, with contracts as nodes and migrations as edges.[^POS-58173] `db migrate` takes the shortest path from the contract in the signature to the one that the database should satisfy. If the database also needs certain [data changes](#the-signature-can-also-record-that-a-migration-has-changed-data), it takes the shortest path that includes them.[^POS-30677]

[^POS-58173]: **POS-58173.** A migration must be a transition from one contract to another, and the nodes of the migration graph are contracts, never states of a database. *Scope:* Every migration on every target. The `from`-contract and the `to`-contract of a migration that changes only data are the same. A database has a state, and its signature records which contract this state claims to satisfy. *Explained in:* [Glossary](../glossary.md#migration-graph)
[^POS-30677]: **POS-30677.** `db migrate` must take a path whose migrations provide every data invariant that the target requires and the signature does not record yet. *Scope:* Every contract space, on every target. If there is no such path, the command refuses. *Explained in:* [Glossary](../glossary.md#invariant)

The order of the migrations follows from the contracts, and not from numbers or dates in the names of their folders. Each database gets what it lacks: one that is three migrations behind gets three, and a new, empty one gets all that it needs from the empty contract on.

If you know Git: a contract is like a commit, a migration like a patch between two commits, and `db migrate` like a checkout.

The graph also shows when a migration is missing. While the author works on the country, a colleague adds a `Post` model in another branch, and plans a migration from A to their new contract, C. After both branches are merged, the code needs a contract with both changes, D:

```mermaid
flowchart LR
  A["A"] -- "country required" --> B["B"]
  A -- "add Post" --> C["C"]
  B -. "missing" .-> D["D: both changes"]
```

Somebody now runs `db migrate` on staging, which satisfies B. Without `--to`, the command takes the contract of the present code, which is D. It finds no path from B to D, and says so before it changes anything. The colleague then plans a migration from B to D, and changes the ref `production` to D in the same pull request. For databases that satisfy C, such as the colleague's own, another migration can be planned from C to D.

With numbered scripts, the scripts of the two branches would simply have run one after the other, without anybody comparing the result with what the merged code needs.

A ref is changed in a pull request, so the team also reviews what the next deploy will do to production ([Refs](migrations/refs.md)).

## `db migrate` checks the database before and after each operation

Before an operation, `db migrate` checks that the schema and the data allow it, and afterwards that the operation has had its effect. This is necessary because the migration was planned from files, and the real database can differ from what they say.

A migration that doesn't do what it promises can't change the signature.[^POS-43362] For each migration, `db migrate` works in this order:

[^POS-43362]: **POS-43362.** A migration that doesn't do what it promises must not change the signature: the signature may name a contract only if the schema satisfies it. *Scope:* Every contract space, on every target, in every command that signs. The exception is the Prisma contract space, because introspection hides its tables. For a contract in the middle of a path, `db migrate` relies on the checks of the operations. *Explained in:* [Data contract: The contract lists what the database must have and your queries may use](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Data contract: The signature says which contract a database was checked against](data-contract.md#the-signature-says-which-contract-a-database-was-checked-against), [Runtime and middleware](runtime-and-middleware.md#the-client-only-warns-if-the-database-has-a-different-contract)

1. It checks that the signature names the `from`-contract, and stops if it names another.[^POS-72669]
2. It runs the operations, each with a *precheck* and a *postcheck*.[^POS-49675]
3. If this is the last migration of the run, it compares the whole schema with the `to`-contract.
4. When all of this has succeeded, it writes the `to`-contract into the signature.

[^POS-72669]: **POS-72669.** `db migrate` must compare the signature with the `from`-contract of each migration before it runs the migration, stop if they differ, and write the `to`-contract into the signature after it. *Scope:* Every migration on the path, in each contract space, on every target. A contract space without a signature counts as satisfying only the empty contract. After the last migration, it writes the signature only once the schema has been compared (POS-43362), except in the Prisma contract space. *Explained in:* [Glossary](../glossary.md#contract-signature), [Principles](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract)
[^POS-49675]: **POS-49675.** `db migrate` must run the checks of each operation before and after it, and compare the schema with the last `to`-contract after the operations. *Scope:* Every migration on every target. An operation whose postchecks all pass beforehand is skipped, and one without a postcheck never is. The schema is compared once for a contract space, after its last migration, and not for the Prisma contract space, because introspection hides its tables. *Explained in:* [ADR 364](../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)

For the migrations before the last one, it relies on the checks of their operations.

Suppose that the author's query skips users who have two billing addresses. In production, the first operation runs, and its postcheck finds users who still have no country. The run stops. The column still allows `NULL`, and the signature still names A. PostgreSQL and SQLite undo the whole run. MySQL, MariaDB and MongoDB can't do that, so the countries that were filled in stay.

The author corrects the query, the change is reviewed, and the deploy runs the same command again. It skips an operation if its postcheck shows that its work is done already. This time, every user gets a country, the column forbids `NULL`, and the signature names B ([Running a migration](migrations/running.md)).

## Prisma ORM reports mistakes early, and says what to do next

Each command looks for the mistakes that can be found at its point on the way to production:

- **`migration check`** reads only the files in the repository. It finds migrations that are damaged or incomplete, and refs to a contract that appears in no migration. A team should run it in [CI](../../architecture%20docs/subsystems/8.%20CI%20Integration.md) on every pull request, and merge none while it fails.
- **`db migrate --dry-run`** reads the signature of the real database. It shows which migrations a deploy would run there, or why it would be refused, and changes nothing ([Checking a migration before the deploy](migrations/previewing.md)).[^POS-66222]
- **`db migrate`** itself finds what depends on the schema and the data in the database, such as the users who still have no country. Prisma ORM offers no service that tries a migration out beforehand ([ADR 365](../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)).[^POS-43763]
- **`db verify`** belongs after the migrations in a deploy, and stops the deploy if the database doesn't satisfy the contract of the new code. If the colleague had forgotten to change the ref to D, `db migrate --to production` would have found nothing to do, and `db verify` would have reported that production is signed with B and not with D ([Verifying and signing a database](migrations/verifying.md)).

[^POS-66222]: **POS-66222.** `db migrate --dry-run` and `migration status` must read the database that they report on and start where it is, so they have no `--from` and there is no preview of a deploy without the database. *Scope:* Every contract space, also in CI and for pull requests. `migration graph` shows the migrations without a database, and `migration plan` and `migration new` have a `--from`, because it says where a new migration starts. *Explained in:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Declined features](declined-features.md), [Declined features: Declined features](declined-features.md#declined-features)
[^POS-43763]: **POS-43763.** Neither the command line nor Prisma ORM may provide a preflight service, which evaluates before a deploy whether an operation of a migration would fail. *Scope:* Every target. A target or an extension may provide such a service as an optional capability, and Prisma ORM then hands the migration to it and shows the result. `db migrate --dry-run` is no preflight service: of the possible failures, it shows only what the run would refuse before its first operation, and not a capability that the server lacks. *Explained in:* [ADR 365](../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)

An error message says what the reader can do.[^POS-75084] On staging, after the two branches were merged, it says that the database is signed with B, that the code needs D, and which command plans the missing migration.

[^POS-75084]: **POS-75084.** An error of a migration command must lead its reader to a concrete remedy. *Scope:* Every command of the subject Migrations. The reader is often an agent, which does what the error offers. If no command can help, for example because the version of the server lacks a capability, the error says what is missing, and what the user can do without a command, such as to upgrade the database or to remove the capability from the contract. Resetting or dropping the database is never a remedy. *Explained in:* [Errors](errors.md#no-error-advises-resetting-a-database-or-changing-its-policies)

No error message ever suggests resetting the database, and there is no command for it.[^POS-37063] The reader is often an agent, and an agent does what the message says. A reset would make nearly every error go away, and the data with it.

[^POS-37063]: **POS-37063.** Prisma 8 must have no command that resets or drops a database, and no error, document or skill may recommend one to fix a problem with a migration, a signature or a contract. *Scope:* Every database, also one whose data is disposable. Whoever has created an empty scratch database to rehearse a deploy may drop it afterwards, because this repairs nothing. *Explained in:* [ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)

## The signature can also record that a migration has changed data

The contract lists no data, so it can't show whether a change of data was made in a database. Some months later, the team notices that some countries read "Germany" and others "DE", and writes a migration that turns them all into codes. The column is text before and after. So the database satisfies the same contract before the change and after it, but the new code works only after it.

The author therefore gives the change an id, `country-codes`. Prisma ORM calls it a *data invariant*. When the migration has run, the signature lists the id. A ref lists the ids that its environment needs, so the author adds `country-codes` to `production`. The next deploy finds that the signature lacks it, and runs the migration that provides it.

This migration changes only data, so its `from`-contract and its `to`-contract are the same. A migration that also changes the schema can have a data invariant, too. One that has the same contract on both sides and changes no data isn't allowed,[^POS-52868] because it would do nothing.

[^POS-52868]: **POS-52868.** A migration whose `from`-contract and `to`-contract are the same must change data. *Scope:* Every migration on every target. It needs at least one operation of the class `data`, and is refused otherwise.

A data invariant says that the change was made once. It doesn't stop anybody from writing "Germany" again tomorrow. If that has to be impossible, the contract has to forbid it.

## An extension of Prisma ORM can bring its own contract and migrations

An extension is a package that adds something to Prisma ORM, such as a new column type. It brings a contract and migrations if it needs tables or types of its own in the database. The database then has a separate signature for the extension, and `db migrate` runs the extension's migrations together with those of the application.

A contract with its migrations and its signature is called a *contract space*. The team plans migrations only for the application's contract space.[^POS-79266] An extension's tables are changed only by the migrations that come with the extension ([Contract spaces](migrations/contract-spaces.md)).[^POS-25785]

[^POS-79266]: **POS-79266.** Planning a migration and every argument that names a contract or a ref concern only the contract space of the application. *Scope:* `migration plan`, `migration new`, `migration ref`, `--from`, `--to` and `--advance-ref`. `db sign` is the exception: it moves the ref in each contract space that it signs.
[^POS-25785]: **POS-25785.** The contract space of an extension must be changed only by the migrations that the extension brings, up to its newest contract. *Scope:* `db migrate`, `db init` and `db update`. The last two do so also if the change policy permits only `reconcile`, but refuse a migration with an operation of a class that they don't allow: `db init` allows only additive ones, and `db update` none of the class `data`, such as data transforms. An extension that ships no migrations, because Prisma changes nothing that it declares, is only signed.

## `db update` changes a database without a migration

`db update` compares the schema of the database with the contract, and immediately runs the operations that are needed to make the database satisfy it.[^POS-40320] It also drops tables that the contract doesn't list, with some exceptions ([Changing a database](migrations/changing-a-database.md)). It asks before it deletes data. Then it writes the contract into the signature.

[^POS-40320]: **POS-40320.** `db update` must plan its changes from the live database, and neither walk the migration graph nor write a migration. *Scope:* The application's contract space, on every target. The contract space of an extension is excepted: `db update` changes it by the extension's migrations. *Explained in:* [Glossary](../glossary.md#plan), [Command line](command-line.md#every-question-that-a-command-asks-has-a-flag)

This is quick while a model is still being worked on. Before the author planned the migration, they tried the required country out in this way on their own database, in which every user has one. They looked at the sign-up form, changed the model twice more, and ran `db update` each time. Nobody needs a reviewed migration for each of these steps.

But nobody reviews what `db update` does, and there is no migration to run on the next database. The signature can then also name a contract that appears in no migration, and `db migrate` refuses such a database.[^POS-62109] So migrations are for databases whose schema changes have to be controlled, above all to preserve their data.

[^POS-62109]: **POS-62109.** `db migrate` must refuse, before it runs an operation, if a signature in the database names a contract that is not in the migration graph of its contract space. *Scope:* Every contract space, on every target, also in a dry run. An extension that ships no migrations is the exception. `migration status` only warns. *Explained in:* [ADR 218](../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)

Two related commands work without migrations as well. `db init` creates what a database lacks and deletes nothing, so a new one can be used at once.[^POS-38172] `db sign` changes no table: it compares an existing database with the contract, and writes the signature if the database satisfies it.[^POS-69583] This is how a database that was built without Prisma ORM is taken over ([ADR 122](../../architecture%20docs/adrs/ADR%20122%20-%20Database%20Initialization%20%26%20Adoption.md)).

[^POS-38172]: **POS-38172.** `db init` must run only operations that add to the schema, and fail if the contract needs any other, or if the signature of the application names another contract. *Scope:* Every run of `db init`, on every target. The contract space of an extension goes on from the contract that its signature names, also only by operations that add to the schema.
[^POS-69583]: **POS-69583.** `db sign` must refuse if the schema does not satisfy the contract, and must never change the schema. *Scope:* Every target, for each contract space by itself: a space that fails is not signed. Prisma's own tables are brought up to date first. *Explained in:* [Principles](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract: The contract lists what the database must have and your queries may use](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Data contract: The signature says which contract a database was checked against](data-contract.md#the-signature-says-which-contract-a-database-was-checked-against)

## Each database can record which changes it allows

In the database, the team records a *change policy*, which allows migrations (`migrate`), changes that are worked out by comparing the database with the contract, as `db update` does (`reconcile`), or both. It also records a *data protection policy*, which says whether a change may delete data or, on PostgreSQL, remove row-level security: never, only with consent, or freely. Every command that changes the application's schema obeys them.[^POS-86008][^POS-79931]

[^POS-86008]: **POS-86008.** A command must refuse to change a database if the change policy doesn't permit the strategy that the command uses. *Scope:* `db migrate` and a Composer deploy need `migrate`. `db init`, `db update` and `db sign` need `reconcile`. A dry run is refused like the run itself. The error is `MIGRATION.CHANGE_POLICY_FORBIDS`. The policy of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. The only exception is `db sign --force` (POS-74780). *Explained in:* [ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-79931]: **POS-79931.** Under the level `forbidden`, `db update` must refuse an operation that the setting covers, even with `--delete` or `--allow`, and `db migrate` must refuse a run that contains a migration with one. *Scope:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. The error is `MIGRATION.DATA_PROTECTION_FORBIDS`. The level of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. A migration that copies the data elsewhere before it drops the original is refused, too: only `--rename`, or `--convert` in `migration plan`, avoids the loss. Raw SQL and a data transform count as a loss only if their recorded class is `destructive`, and never for `accessWidening`. *Explained in:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

If nothing is recorded, both ways are allowed, and deleting data needs consent.[^POS-86363][^POS-74908] `db update` asks for it before it changes anything, and `migration plan` before it writes the migration.[^POS-10944][^POS-70927] `db migrate` doesn't ask.[^POS-69727] So if an author writes an operation by hand that deletes data, the review has to find it.

[^POS-86363]: **POS-86363.** A database that records no change policy permits both `migrate` and `reconcile`. *Scope:* Every target. *Explained in:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-74908]: **POS-74908.** A database that records no level for `dataLoss` or `accessWidening` has the level `with-consent` for it. *Scope:* Every target. *Explained in:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-10944]: **POS-10944.** Under the level `with-consent`, `db update` must have the user's consent to each operation that the setting covers before it runs anything. *Scope:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails. *Explained in:* [ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)
[^POS-69727]: **POS-69727.** Under the levels `with-consent` and `permitted`, `db migrate` runs a migration with operations that the setting covers, without a question. *Scope:* The settings `dataLoss` and `accessWidening`, on every target, also for a loss that somebody wrote into the migration by hand, and for a change of access, about which `migration plan` doesn't ask. *Explained in:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

The policies are stored in the database because no command can tell whether a database is production.[^POS-51379][^POS-96780] The address doesn't show it, and separate commands for production would help only those who choose the right one. In the example, the team writes into the ref `production` that this database allows only migrations, and runs one deploy with `--permit-policy-change`, which records it in the database ([The change policy and the data protection policy](migrations/policies.md)).[^POS-96283] If somebody then runs `db update` there by mistake, it refuses.

[^POS-51379]: **POS-51379.** Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository. *Scope:* Every target. A ref only declares which policies its database should have. *Explained in:* [ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-96780]: **POS-96780.** Only the policies that a database records may say which changes are permitted on it, and never whether it is production. *Scope:* Every command that changes a database. Its URL, the name of its environment and its migration ledger play no part. With `--permit-policy-change`, the policies that the ref declares count. *Explained in:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-96283]: **POS-96283.** Only a run with `--permit-policy-change` may write the policies that a ref declares into the database, and only after its other changes have succeeded. *Scope:* `db migrate`, `db update` and the control API, on every target. On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay. *Explained in:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

So `db migrate` works in the same way everywhere, and there are no separate commands for development and for deploys ([The commands for migrations](migrations/commands.md)).[^POS-78044] What differs is the database: which contract its signature names, and which changes it allows.

[^POS-78044]: **POS-78044.** One command, `db migrate`, must run migrations in every environment, without a variant for development or for deploys, such as `migrate dev` or `migrate deploy`. *Scope:* Every command of Prisma 8. The database and the contract to reach differ between environments, and not the command. *Explained in:* [The change policy and the data protection policy](migrations/policies.md#each-database-records-its-own-policies)

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Changing a database](migrations/changing-a-database.md): When to change a database with migrations and when with `db update`, and what the choice costs. What `db update` adds and removes, how a developer gets from trying things out to one migration, how a new database is set up, how a migration is undone, which side to correct after drift, and how a database comes back into the migration graph. For example: a small team whose only database holds orders needs migrations. How a database is made to refuse one of the two ways belongs to "The change policy and the data protection policy", and what a plan asks to "Planning a migration".
- [The commands for migrations](migrations/commands.md): Which command does what to the repository or to a database, how a contract or a migration is named on the command line, and what takes the place of Prisma 7's commands. Then why the commands are divided in this way, and the rules for new ones and for the words in messages. For example: no command writes a migration and runs it. What all commands of Prisma ORM have in common belongs to "Command line".
- [Contract spaces](migrations/contract-spaces.md): How an application, its extensions and Prisma ORM keep their tables in one database without getting in each other's way: how an extension's migrations get into the repository, who changes which table and in which order, and what becomes of the tables when an extension is removed. For example: a deploy doesn't need the package of an extension. What else an extension can add belongs to "Extensions".
- [Drawing the migration graph](migrations/drawing-the-graph.md): How the graph of migrations is shown: lines, branches, labels. For example: `migration list`, `migration graph` and `migration status` draw the same tree. What the graph is belongs to "Migrations".
- [The files of a migration](migrations/migration-files.md): What `migration.ts`, `ops.json` and `migration.json` are, why only the two JSON files count, and what protects them. What the snapshot store is for, which files a deploy needs, when a migration may still be corrected, and why old ones stay when they are squashed. For example: a change in `migration.ts` that nobody has run doesn't change what a deploy does. How the operations get into the files belongs to "Planning a migration", and what happens in the database to "Running a migration".
- [The planner and the runner](migrations/planner-and-runner.md): Which part of Prisma ORM does what in a migration: the planner, the runner, the check of a schema, the control client and the command line. How to find the place for a new kind of change, a new check or a new error, and what somebody brings who adds a database. For example: the planner never asks the user, but lists what a plan would lose. What users see of this belongs to "Planning a migration" and "Running a migration", and what a target consists of to "Databases".
- [Planning a migration](migrations/planning.md): How `migration plan` turns the difference between two contracts into a migration: what it plans without a question, what it asks, when existing rows get a temporary value, and what it refuses. How a change of data is written by hand, what an operation class says, and at which contract a migration starts. For example: a table whose `@@map` has changed is renamed without a question. What the written files are belongs to "The files of a migration", and how a migration is run to "Running a migration".
- [The change policy and the data protection policy](migrations/policies.md): How a team records in a database whether it may be changed only by migrations, and whether an operation may lose data or remove row-level security. What each command does under these policies, how a policy gets from a ref into the database, what the policies can't stop, and why no error suggests changing one. For example: by default, `db migrate` drops a table without a question. When migrations are the right way belongs to "Changing a database", and the file in which a ref declares policies to "Refs".
- [Checking a migration before the deploy](migrations/previewing.md): What a team can find out about a migration before it is deployed: what `migration check` sees in the files, how `db migrate --dry-run` lists what a deploy will run, and which access it needs. Why there is no preview without the database, no shadow database and no trial service. For example: a dry run that passes doesn't promise that the deploy succeeds. What the run itself does belongs to "Running a migration".
- [Refs](migrations/refs.md): How a ref, a small file in the repository, says what the next deploy will do to an environment's database, who may change what it requires, and how the `db` ref records where the development database is. For example: no error advises removing a data invariant from a ref to make a deploy pass. What the policies in a ref mean belongs to "The change policy and the data protection policy".
- [Running a migration](migrations/running.md): What `db migrate` does in a database: which migrations it runs, when it refuses, how it checks each operation, when it updates the signature, and what is left if a run fails. What happens when two runs meet, and which postcheck an operation needs. For example: a failed run is repeated with the same command, and skips what is done already. What a team can find out beforehand belongs to "Checking a migration before the deploy", and what a database allows to "The change policy and the data protection policy".
- [Verifying and signing a database](migrations/verifying.md): How `db verify` finds out whether a database satisfies its contract, what to do about each thing that it finds, and how `db sign` signs a database that wasn't built with Prisma ORM. For example: tables that the contract doesn't list are no difference, unless somebody asks for them with `--strict`. How a schema that differs is corrected belongs to "Changing a database".

**ADR**

- [ADR 001: Migrations as Edges](../../architecture%20docs/adrs/ADR%20001%20-%20Migrations%20as%20Edges.md)
- [ADR 009: Deterministic Naming Scheme for Constraints](../../architecture%20docs/adrs/ADR%20009%20-%20Deterministic%20Naming%20Scheme.md)
- [ADR 021: Contract signature storage & verification modes](../../architecture%20docs/adrs/ADR%20021%20-%20Contract%20Signature%20Storage.md)
- [ADR 028: Migration structure & operations](../../architecture%20docs/adrs/ADR%20028%20-%20Migration%20Structure%20%26%20Operations.md)
- [ADR 037: Transactional DDL fallback & compensation](../../architecture%20docs/adrs/ADR%20037%20-%20Transactional%20DDL%20Fallback.md)
- [ADR 038: Operation idempotency classification & enforcement](../../architecture%20docs/adrs/ADR%20038%20-%20Operation%20idempotency%20classification%20%26%20enforcement.md)
- [ADR 039: Migration graph path resolution & integrity](../../architecture%20docs/adrs/ADR%20039%20-%20Migration%20graph%20path%20resolution%20%26%20integrity.md)
- [ADR 040: Node task execution environment & sandboxing](../../architecture%20docs/adrs/ADR%20040%20-%20Node%20task%20execution%20environment%20%26%20sandboxing.md)
- [ADR 041: Custom operation loading via local packages + preflight bundles](../../architecture%20docs/adrs/ADR%20041%20-%20Custom%20operation%20loading%20via%20local%20packages%20%2B%20preflight%20bundles.md)
- [ADR 043: Advisory lock domain & key strategy](../../architecture%20docs/adrs/ADR%20043%20-%20Advisory%20lock%20domain%20%26%20key%20strategy.md)
- [ADR 101: Advisors framework](../../architecture%20docs/adrs/ADR%20101%20-%20Advisors%20Framework.md)
- [ADR 102: Squash-first policy & squash advisor](../../architecture%20docs/adrs/ADR%20102%20-%20Squash-first%20policy%20%26%20squash%20advisor.md)
- [ADR 116: Extension-aware migration ops](../../architecture%20docs/adrs/ADR%20116%20-%20Extension-aware%20migration%20ops.md)
- [ADR 122: Database initialization & adoption](../../architecture%20docs/adrs/ADR%20122%20-%20Database%20Initialization%20%26%20Adoption.md)
- [ADR 123: Drift Detection, Recovery & Reconciliation](../../architecture%20docs/adrs/ADR%20123%20-%20Drift%20Detection%2C%20Recovery%20%26%20Reconciliation.md)
- [ADR 169: On-disk migration persistence](../../architecture%20docs/adrs/ADR%20169%20-%20On-disk%20migration%20persistence.md)
- [ADR 176: Data migrations as invariant-guarded transitions](../../architecture%20docs/adrs/ADR%20176%20-%20Data%20migrations%20as%20invariant-guarded%20transitions.md)
- [ADR 187: MongoDB schema representation for migration diffing](../../architecture%20docs/adrs/ADR%20187%20-%20MongoDB%20schema%20representation%20for%20migration%20diffing.md)
- [ADR 188: MongoDB migration operation model: data-driven commands and checks](../../architecture%20docs/adrs/ADR%20188%20-%20MongoDB%20migration%20operation%20model.md)
- [ADR 189: Structural index matching for MongoDB migrations](../../architecture%20docs/adrs/ADR%20189%20-%20Structural%20index%20matching%20for%20MongoDB%20migrations.md)
- [ADR 190: CAS-based concurrency and migration state storage for MongoDB](../../architecture%20docs/adrs/ADR%20190%20-%20CAS-based%20concurrency%20and%20migration%20state%20storage%20for%20MongoDB.md)
- [ADR 191: Generic three-phase migration operation envelope and family-provided serialization](../../architecture%20docs/adrs/ADR%20191%20-%20Generic%20three-phase%20migration%20operation%20envelope.md)
- [ADR 192: ops.json is the migration contract](../../architecture%20docs/adrs/ADR%20192%20-%20ops.json%20is%20the%20migration%20contract.md)
- [ADR 193: Class-flow as the canonical migration authoring strategy](../../architecture%20docs/adrs/ADR%20193%20-%20Class-flow%20as%20the%20canonical%20migration%20authoring%20strategy.md)
- [ADR 194: Plans carry their own authoring surface](../../architecture%20docs/adrs/ADR%20194%20-%20Plans%20carry%20their%20own%20authoring%20surface.md)
- [ADR 195: Planner IR with two renderers (OpFactoryCall pattern)](../../architecture%20docs/adrs/ADR%20195%20-%20Planner%20IR%20with%20two%20renderers.md)
- [ADR 196: In-process emit for class-flow targets](../../architecture%20docs/adrs/ADR%20196%20-%20In-process%20emit%20for%20class-flow%20targets.md)
- [ADR 197: Migration packages snapshot their own contract](../../architecture%20docs/adrs/ADR%20197%20-%20Migration%20packages%20snapshot%20their%20own%20contract.md)
- [ADR 198: Migration runner decoupled from driver via visitor SPIs](../../architecture%20docs/adrs/ADR%20198%20-%20Runner%20decoupled%20from%20driver%20via%20visitor%20SPIs.md)
- [ADR 199: Storage-only migration identity](../../architecture%20docs/adrs/ADR%20199%20-%20Storage-only%20migration%20identity.md)
- [ADR 200: `placeholder(slot)` for unfilled scaffolded migration slots](../../architecture%20docs/adrs/ADR%20200%20-%20Placeholder%20utility%20for%20scaffolded%20migration%20slots.md)
- [ADR 208: Invariant-aware migration routing](../../architecture%20docs/adrs/ADR%20208%20-%20Invariant-aware%20migration%20routing.md)
- [ADR 213: Codec lifecycle hooks](../../architecture%20docs/adrs/ADR%20213%20-%20Codec%20lifecycle%20hooks.md)
- [ADR 224: Control policy: a framework-locked vocabulary with family-owned dispatch](../../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)
- [ADR 228: Migration apply ledger is a per-migration journal](../../architecture%20docs/adrs/ADR%20228%20-%20Migration%20apply%20ledger%20is%20a%20per-migration%20journal.md)
- [ADR 232: A migration is authored against its start and end contract snapshots](../../architecture%20docs/adrs/ADR%20232%20-%20A%20migration%20is%20authored%20against%20its%20start%20and%20end%20contract%20snapshots.md)
- [ADR 234: Content-addressed wire names for Postgres-normalized objects](../../architecture%20docs/adrs/ADR%20234%20-%20Content-addressed%20wire%20names%20for%20Postgres-normalized%20objects.md)
- [ADR 235: The schema differ walks two derived schema IRs](../../architecture%20docs/adrs/ADR%20235%20-%20The%20schema%20differ%20walks%20two%20derived%20schema%20IRs.md)
- [ADR 240: Contract snapshots live in a content-addressed store](../../architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)
- [ADR 243: Name-identified indexes and exact-name adoption](../../architecture%20docs/adrs/ADR%20243%20-%20Name-identified%20indexes%20and%20exact-name%20adoption.md)
- [ADR 244: Check constraints are opaque wire-named expressions](../../architecture%20docs/adrs/ADR%20244%20-%20Check%20constraints%20are%20opaque%20wire-named%20expressions.md)
- [ADR 307: No recovery resets or drops a database](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)
- [ADR 317: MongoDB indexes carry their names](../../architecture%20docs/adrs/ADR%20317%20-%20MongoDB%20indexes%20carry%20their%20names.md)
- [ADR 324: The same coordinate is the same object](../../architecture%20docs/adrs/ADR%20324%20-%20The%20same%20coordinate%20is%20the%20same%20object.md)
- [ADR 338: Names Prisma puts in a database or a query begin with `prisma`](../../architecture%20docs/adrs/ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md)
- [ADR 339: Each target has a contract space for Prisma's own tables](../../architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)
- [ADR 344: Storing contracts in the database is a family capability that a project setting controls](../../architecture%20docs/adrs/ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md)
- [ADR 348: Migration intent is stated on the command line, not in the contract](../../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line%2C%20not%20in%20the%20contract.md)
- [ADR 364: Prisma ORM does not use a shadow database](../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
- [ADR 365: The CLI and Prisma ORM provide no preflight service](../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)

**Design Doc**

- [Migration System](../../architecture%20docs/subsystems/7.%20Migration%20System.md): Decides what a command must ask before it loses data or changes access, when a plan is refused, which operations count as destructive, and who may remove a contract signature. Explains how planner, runner and contract spaces work today, what each `--rename`, `--delete`, `--convert` and `--backfill` plans on each database, and how migration files, refs and the commands work.
- [CI Integration](../../architecture%20docs/subsystems/8.%20CI%20Integration.md): Decides that Prisma ORM never uses a shadow database, because each migration records the contracts it starts and ends at, that a preflight service comes from the user's stack, and that CI always emits the contract again and never trusts the committed copy. Explains how a pipeline checks migrations offline with `migration check`, previews a deploy with `db migrate --dry-run`, and checks the database afterwards with `db verify`.
- [Migration domain](../10-domains/migration/README.md): The terms of the migration system one by one, what each command does, which questions the commands answer, and why each word was chosen, such as `set` for a ref. How a database is initialized or signed. For example: "schema" always means the live database. `migrate` is now `db migrate`, and `ref` is `migration ref`. `contract show` and `contract diff` don't exist.

**Pages of other subjects that concern this one**

- [ADR 161: Explicit foreign key constraint and index configuration](../../architecture%20docs/adrs/ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md) (Data contract): A foreign key and the index that backs it are two entities in the contract. If one is absent, it simply isn't there, and no flag says so. The foreign key names the index, primary key or unique constraint that serves it. A relation gets an index of its own unless it says `index: false`, and an index that duplicates another is left out. `constraint: false` stores no foreign key.
- [ADR 210: Index-type registry](../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md) (Data contract): The database target and the extensions of a contract register which types of index it can name, each with a validator for its options. An unknown type or a wrong option is refused when the contract is built, and not when it is loaded. An extension can only register an access method of the database, such as `bm25`, and brings no code that writes SQL. A changed index is dropped and created again.
- [ADR 212: Contract spaces](../../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md) (Extensions): An extension that installs tables or other objects ships its own contract and migrations, a *contract space*. Prisma plans, applies and verifies it like the application's, but before it. The project's repository holds a copy of its files, so applying and verifying don't need the package. Each space has its own signature in the database. Removing an extension drops nothing that it created.
- [ADR 254: Data types and casts](../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md) (Types and values): Each value has a data type, such as `pg/int8`. It alone defines the type's name in the database, its parameters, and the one form of a value in the contract. A codec only converts this value for the application and the database. A written value needs the column's type, or a cast that this type declares, and is never rounded. Dates, JSON and bytes have a tag, but MongoDB's calendar date is text.
- [ADR 264: A model names its storage verbatim, and a rename is an operation](../../architecture%20docs/adrs/ADR%20264%20-%20A%20model%20names%20its%20storage%20verbatim%2C%20and%20a%20rename%20is%20an%20operation.md) (Data contract): A model names its table or MongoDB collection exactly as the model is written, and another name is always stated with `@@map`. Changing a storage name renames the storage. If a model keeps its name and only `@@map` changes, the planner does this by itself (ADR 324). A renamed model is stated with `--rename`. The planner never infers a rename from two tables that look alike.
- [ADR 267: A table may hold columns its model does not map](../../architecture%20docs/adrs/ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md) (Data contract): A table can have columns that no field maps, and a table can have no model at all. Migrations create and check them like any others, but the ORM never returns, writes or accepts them, not even from untyped code. `@ignore` and `@@ignore` in a Prisma 7 schema are read this way. A junction table that a relation goes through is a model.
- [ADR 273: A column of a type no data type claims is a raw column](../../architecture%20docs/adrs/ADR%20273%20-%20A%20column%20of%20a%20type%20no%20data%20type%20claims%20is%20a%20raw%20column.md) (Types and values): A column of a database type that Prisma doesn't model, such as `ltree`, is declared ``Raw(sql`ltree`)``. Its values pass through unchanged, typed `unknown`, and the ORM offers no filters or ordering on it. Migrations write the text as given, and `db verify` compares it with the type that the catalog prints. Prisma 7's `Unsupported("...")` is read as a raw column without a field.
- [ADR 286: Prisma 8 does not fully manage native Postgres enums](../../architecture%20docs/adrs/ADR%20286%20-%20Prisma%208%20does%20not%20fully%20manage%20native%20Postgres%20enums.md) (Types and values): On PostgreSQL, an `enum` in the contract is stored in a column with a `CHECK` constraint, and not as a native enum type. Native enum types are supported, too. `migration plan` only appends new values to one that Prisma manages, and never changes one that something else manages, such as Supabase's. Use an `enum` in the contract instead, or write the migration by hand to rename, remove or reorder the values of a native enum.
- [ADR 309: Value objects are storage entities, and a discriminator column names a value set](../../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md) (Data contract): Value objects stand in the storage part of the contract, and on SQL the values that tell variants apart do, too. So a renamed key changes the storage hash, and migrations notice it. PostgreSQL and MongoDB enforce both, and PostgreSQL also a variant's required fields in a shared table. SQLite and MySQL enforce none of this, so such a migration there has no operations.
- [ADR 312: A Postgres extension is a contract entity, and db sign refuses a space with unmet invariants](../../architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md) (Data contract): The application declares each PostgreSQL extension that it needs in its contract, such as `extension vector {}`, in the schema that it chooses. Prisma creates and verifies it, and records no version. A Prisma extension that declares one is refused. `db sign` refuses an extension's contract space if a migration that the space requires hasn't run. `contract emit` writes the files of these spaces.
- [ADR 321: An extension in the unbound namespace is found through the search_path, never in Prisma's schema](../../architecture%20docs/adrs/ADR%20321%20-%20An%20extension%20in%20the%20unbound%20namespace%20is%20found%20through%20the%20search_path%2C%20never%20in%20Prisma%27s%20schema.md) (Data contract): A PostgreSQL extension that a contract declares in `namespace unbound` may be in any schema on the connection's search path. Prisma creates it without naming a schema and never moves it. If it is in a schema reserved for Prisma's own tables, `prisma` or `prisma_contract`, verification fails and advises declaring it in a named schema. Without a namespace, a declaration means `public`.
- [ADR 324: Generated files import from the module the facade names](../../architecture%20docs/adrs/ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md) (Data contract): The config names the module from which `contract.d.ts` imports its types, and the one for migration files. The facade's `defineConfig` sets both, also in a facade from another author. If a name is missing, the command stops and writes nothing. Nothing is read from `package.json` or a list of packages. Each target, adapter and extension states an importable module for its types.
- [ADR 331: Stored files carry a format version, and a reader refuses one it does not know](../../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md) (Versions and support): Contracts, snapshots, migrations and refs carry a `formatVersion`. Every Prisma 8 release from `8.0.0` on reads what earlier ones wrote. A release refuses a newer version and unknown fields, except in named open places, so even a new optional field needs a new version, except in what only a family or target below GA writes. It writes the oldest version that holds the data. Operations that pre-releases wrote stay readable in all of Prisma 8.
- [ADR 332: A hash covers what a contract means, by rules that do not change within a major](../../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md) (Data contract): Each hash covers one section of the contract: the storage hash `storage`, the profile hash `requiredCapabilities`, the execution hash `execution`. Target, family and format version are in none. The rules for computing them don't change within a major version, also for families and targets built elsewhere. A mistake in them waits for the next major version.
- [ADR 333: The runtime's contract signature check only warns](../../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md) (Runtime and middleware): When a client first uses the database, it compares the contract with the database's contract signature. A missing, different or unreadable signature never stops the application: it logs one warning, and the query runs. Only a connection error fails the call, and the next call checks again. There is no strict mode. To stop a deploy, run `prisma db verify` in it.
- [ADR 335: A contract lists the capabilities it requires](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md) (Data contract): The author of a SQL contract lists every capability it requires, from lists such as `postgres17` and `postgresDriver`. Nothing is added, and there is no default. `db sign` and the migration commands refuse a database that lacks one. The client checks only its connection, and warns. A feature whose capability isn't listed is unavailable. A published list doesn't change within a major version.

**Other pages**

- [ActiveRecord (Ruby on Rails)](../../architecture%20docs/research/migrations/active-record.md): How do migrations work in Rails Active Record? Its concepts, terms and commands: files ordered by timestamp, the table `schema_migrations`, the schema dump, and what this makes easy or hard.
- [Atlas](../../architecture%20docs/research/migrations/atlas.md): How does Atlas manage database schemas? Its concepts, terms and commands: desired and current state, declarative and versioned migrations, the dev database, the integrity file `atlas.sum`, and what this makes easy or hard.
- [Established Conventions in Migration Systems](../../architecture%20docs/research/migrations/established-conventions.md): What do Rails, Liquibase, Django, Sqitch, Atlas and Prisma 5/6 call the parts of a migration system, where do they differ, and which of these terms and commands suit Prisma 8? A verdict for each concept, with reasons, from before the migration commands were settled.
- [`prisma db init` and `prisma db update`](../../commands/SUMMARY.md): What `db init` and `db update` do, how they differ, which flags they share, and how `db update` reacts if the database already matches the contract, lacks something or conflicts with it. Also how to call both from code. It lacks that both move the `db` ref, and the flags for this.
- [Migration user journeys](../../reference/migration-user-journeys.md): Which commands does a user run, in which order, to start a project, change the contract, plan and review a migration, deploy it, promote a data change, adopt an existing database, or go back to an earlier contract? Each with the user's question and the tests that cover it.

<!-- recall:end -->
