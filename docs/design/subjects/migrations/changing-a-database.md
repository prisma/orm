---
type: Subject Page
title: "Changing a database"
description: "The two strategies by which Prisma changes a database: running migrations with `db migrate`, or making the schema satisfy a contract directly with `db update`. When to use which, the policies in which a database records what it permits, and what a dry run shows and doesn't promise. For example: `db update` refuses a database that permits only migrations. Which contract an environment should have belongs to \"Refs\", and how one migration is run to \"Running a migration\"."
x-presents: [POS-19603, POS-86008]
---

# Changing a database

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

The contract is the application's declaration of what the database must contain, support, and enforce. Prisma 8 has two ways to move a database to a new contract, its *strategies*:[^POS-19603]

[^POS-19603]: **POS-19603.** Prisma 8 must change a database's schema by one of two strategies only: `migrate` runs the migrations on a path through the migration graph, and `reconcile` plans the operations that make the live schema satisfy a contract, and runs them. *Applies to:* The application's contract space, for every command, control API and deploy, on every target. The contract space of an extension is always changed by the extension's migrations. For the change policy, `db sign` counts as `reconcile`, although it changes no schema. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

- **`migrate`** walks the migration graph: it runs, in order, the reviewed migrations committed in `migrations/` that lead from the database's current contract to the target.
- **`reconcile`** plans the operations that make the live database satisfy a contract, runs them, and then signs the database, which records that contract as the one the database is at. Off-graph reconciliation is not migration: it does not produce a migration.

The database decides which changes are permitted there, and not the name of the command ([Migrations](../migrations.md#a-team-can-record-in-a-database-which-changes-are-allowed-there)). Development environments allow automatic reconciliation while staging and production enforce strict guardrails and human approval.

No command can know whether a database is production, and its URL doesn't show it.[^POS-96780] So the database itself records which strategies it permits, and whether a change may lose data or remove row-level security,[^POS-51379] and every command obeys. The guardrails of staging and production are the policies that somebody has recorded there, and the review of each migration. A database in which nobody has recorded any permits both strategies. `db update` then asks before it loses data, and `migration plan` before it writes a migration that does. `db migrate` doesn't ask.

[^POS-96780]: **POS-96780.** Only the policies that a database records may say which changes are permitted on it, and never whether it is production. *Applies to:* Every command that changes a database. Its URL, the name of its environment and its migration ledger play no part. With `--permit-policy-change`, the policies that the ref declares count. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-51379]: **POS-51379.** Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository. *Applies to:* Every target. A ref only declares which policies its database should have. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

## The two strategies

| Strategy | What happens | Commands |
| --- | --- | --- |
| `migrate` | Runs the migrations on a path through the migration graph, from the contract that the database's signature names to the target | `db migrate`, and a deploy with Prisma Composer, our deployment tool |
| `reconcile` | Plans the operations that are necessary to make the live schema satisfy a contract, runs them, and signs the database with this contract | `db update`. `db init` does the same with operations that only add to the schema, and fails if the contract needs others, or if the application's signature names another contract.[^POS-38172] `db sign` counts as `reconcile`, too, but runs no operation: it checks that the schema satisfies the contract, and signs |

[^POS-38172]: **POS-38172.** `db init` must run only operations that add to the schema, and fail if the contract needs any other, or if the signature of the application names another contract. *Applies to:* Every run of `db init`, on every target. The contract space of an extension goes on from the contract that its signature names, also only by operations that add to the schema. *Why:* [Migrations](../migrations.md#db-update-changes-a-database-without-a-migration)


**Migrations are for databases whose schema changes have to be controlled, above all to preserve the data.** Their operations stand in the repository before they run, so a team can review them, and try them on a copy of the data. A migration can also say what happens to the data: how values are converted when the type of a field changes, or which value existing rows get in a field that becomes required. `db update` plans its operations only when it runs, and has no file in which somebody could write this down. So it refuses `--backfill`, and `--convert` of a field, and names the `migration plan` to run instead.

**`reconcile` is the quick strategy, with `db update`, where nobody needs this control,** for example while a contract is still changing every hour. `db update` isn't only for local databases or for development: it runs on every database whose change policy permits it.[^POS-76903] In Prisma 7, `db push` did much the same.

[^POS-76903]: **POS-76903.** `db update` runs on every database whose change policy permits `reconcile`, and isn't only for local databases or development. *Applies to:* Every target, on shared databases, too. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)


**The price of `db update` is that the database can leave the migration graph.** The signature can then name a contract at which no migration starts or ends, and `db migrate` refuses such a database.[^POS-62109] Nor does `db update` run the data changes of the migrations that it passes over. So don't use it on a database that `db migrate` has to change later.

[^POS-62109]: **POS-62109.** `db migrate` must refuse, before it runs an operation, if a signature in the database names a contract that is not in the migration graph of its contract space. *Applies to:* Every contract space, on every target, also in a dry run. An extension that ships no migrations is the exception. `migration status` only warns. *Why:* [ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)

The development database is the exception. There, `db update` is ordinary work, because there is a short way back to migrations. `migration plan` starts at the contract in the `db` ref, and if this contract isn't in the graph, it refuses and prints the commands that lead back: a plan from an end of the graph to the emitted contract, and `db update`, which brings the database and its ref to this contract ([ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)). Any other database gets back by migrations that lead to its present contract and on from it, or is changed with `db update` from then on ([ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)).

Operations that are worked out from a difference can't provide a [data invariant](../../glossary.md#invariant), the record that a migration has changed data. So `db init` and `db update` refuse if a `head` ref of the application's contract space requires one.[^POS-63112] Normally, the application has no such ref ([Refs](refs.md)).

[^POS-63112]: **POS-63112.** `db init` and `db update` must refuse if the `head` ref of the application's contract space requires a data invariant. *Applies to:* Every target, because operations that are worked out from a difference can't provide one. The migrations of an extension can, and these commands run them.

**`db update` reconciles a live database to a target contract without walking the migration graph. It does not produce a migration.**[^POS-40320] It plans from the live schema, whatever contract the signature names.[^POS-69522] So it also corrects drift, such as a column that somebody dropped by hand. If the repository has a snapshot of the contract that the signature names, `db update` uses it, for example to name what would be lost and to recognize what was renamed ([Migration System](../../../architecture%20docs/subsystems/7.%20Migration%20System.md#the-origin-of-db-update)).

[^POS-40320]: **POS-40320.** `db update` must plan its changes from the live database, and neither walk the migration graph nor write a migration. *Applies to:* The application's contract space, on every target. The contract space of an extension is excepted: `db update` changes it by the extension's migrations. *Why:* [Migrations](../migrations.md#db-update-changes-a-database-without-a-migration)
[^POS-69522]: **POS-69522.** `db update` must not refuse a database because of the contract that its signature names, also if that contract is not in the migration graph. *Applies to:* The application's signature in every database whose change policy permits `reconcile`, on every target. An extension's signature has to be in the graph of the extension. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)


**An extension's [contract space](contract-spaces.md) is changed only by the migrations of the extension,** also by `db init` and `db update`, and on a database that permits only `reconcile`.[^POS-25785] These two commands run no operation of a class that they exclude: `db init` runs only those that add to the schema,[^POS-38172] and `db update` no data transforms (class `data`). If a pending migration of an extension has one, they fail with `MIGRATION.POLICY_VIOLATION`, whatever the policies below say. Then `db migrate` can run it, if the change policy permits `migrate`.

[^POS-25785]: **POS-25785.** The contract space of an extension must be changed only by the migrations that the extension brings, up to its newest contract. *Applies to:* `db migrate`, `db init` and `db update`. The last two do so also if the change policy permits only `reconcile`, but refuse a migration with an operation of a class that they don't allow: `db init` allows only additive ones, and `db update` none of the class `data`, such as data transforms. An extension that ships no migrations, because Prisma changes nothing that it declares, is only signed. *Why:* [Migrations](../migrations.md#an-extension-of-prisma-orm-can-bring-its-own-contract-and-migrations), [Contract spaces](contract-spaces.md#an-extension-is-changed-only-by-its-own-migrations)


### If the contract and the database conflict, `db init` keeps the database

Say a database has a table `user` whose column `age` is `text`, and the contract declares `age` as an integer. That is a *conflict*: the contract asks for something that the database can't have unless something already in it changes. `db init` only adds, so it stops.

**It then says to change the contract, and never the database.** The steps are to declare `age` as text, to run `contract emit`, and to run `db init` again.[^POS-81675]

[^POS-81675]: **POS-81675.** If the contract conflicts with what the database has, `db init` must say to change the contract, and never the database. *Applies to:* Its messages and next actions about the application's contract, while it plans and while it runs, on every target. What a database has is its objects and their definitions, the values in its rows, and who can see the rows. It doesn't concern a database that the application has signed with another contract: `db init` must fail there for that reason (POS-38172). In the contract space of an extension, the advice is another version of the extension. *Why:* [Migrations](../migrations.md#db-update-changes-a-database-without-a-migration)

The reason is why people run `db init`: to set up a new database, or to bring an existing one under Prisma. So we take them to have decided that Prisma must not change what is there. That is the objects and their definitions, the values in the rows, and who can see the rows. `db update` would convert the column, and a warning or a dry run before it doesn't make that the right advice. Somebody can still want the database to change, but that is a decision of its own, and `db init` doesn't suggest it.

The conflict can also be in the rows. They have no value for a new required enum field: then the field is made optional. Or a new unique constraint meets duplicates: then it is left out.

When `db init` stops for another reason, the error itself says what to do. Examples are a change policy that permits only migrations, a signature that names another contract,[^POS-38172] a capability that the server lacks, and a name that is reserved for Prisma. A conflict in the contract space of an extension is another case, because its contract isn't the user's to change: there, the advice is another version of the extension.

What `db init` should say on a database that it has signed, and that has changed since, is open. The changed contract would be another one than the signature names, so the next run would have to fail. Today `db init` goes on there, which is a fault (TML-4676).

`db init` still changes something that is there in two cases:

- On PostgreSQL and SQLite, a new required column of a simple type, such as text or a number, writes a temporary value into the rows that exist. That is the planner's rule for every command.[^POS-67696][^POS-96003] On PostgreSQL, `db init` also switches on row-level security for a table that exists, which can hide rows from a role that saw them. Whether `db init` should stop instead is open (TML-4616).
- On SQLite, some additions rebuild the table, such as a new required column without a default. The rebuild loses the indexes and triggers that the contract doesn't declare, and `db init` doesn't say so. That is a fault (TML-4618).

[^POS-67696]: **POS-67696.** If a plan gives existing rows a temporary value, it must report the value. *Applies to:* A new required field of a model, on every target. Where its type has no safe value, or the field is unique or an enum, there is none, and the migration runs only while the table is empty. An optional field of a model that becomes required gets none either. In `migration plan`, `--backfill` lets the user choose the value. For a field of a value object, POS-94698 says when it gets one. *Why:* [Planning a migration](planning.md), [Planning a migration: What the planner decides, asks and refuses](planning.md#what-the-planner-decides-asks-and-refuses)
[^POS-96003]: **POS-96003.** `migration plan`, `db init` and `db update` must use the same planner. *Applies to:* Every target, for the application's contract space. `migration plan` gives it the schema derived from the contract at the start, and the other two the live schema. *Why:* [Planning a migration](planning.md#all-commands-plan-with-the-same-planner)

And two texts on PostgreSQL still break the rule, although the steps beside them are right (TML-4677). One is the explanation of an extension that is in the PostgreSQL schema of Prisma's own tables. The other is the description of the check that the name of a new sequence is free.

## Which changes a database allows

**Every database records two policies about itself, and every command that changes a database obeys them**[^POS-51379] ([ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)). They stand in its [database config](../../glossary.md#database-config), so that a command knows them without the repository. They alone say which changes are permitted,[^POS-96780] unless a run is told to [take over those of a ref](#how-the-policies-change). No command knows whether a database is production: neither its URL nor the name of its environment plays a part. So `db update` runs on a production database like on any other, until its change policy excludes it.


**The *change policy* is the set of these strategies the database permits:** `migrate`, `reconcile` or both. A command that uses another one refuses with `MIGRATION.CHANGE_POLICY_FORBIDS`.[^POS-86008] A database that records none, such as a new one, permits both.[^POS-86363]

[^POS-86008]: **POS-86008.** A command must refuse to change a database if the change policy doesn't permit the strategy that the command uses. *Applies to:* `db migrate` and a Composer deploy need `migrate`. `db init`, `db update`, their dry runs and `db sign` need `reconcile`. The policy of the database counts, or with `--permit-policy-change` the one that the ref declares. The only exception is `db sign --force`. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-86363]: **POS-86363.** A database that records no change policy permits both `migrate` and `reconcile`. *Applies to:* Every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**`db sign --force` is the one exception.** It signs a database whose change policy doesn't permit `reconcile`, but still checks that the schema satisfies the contract, and changes neither the schema nor a policy.[^POS-74780] It exists for upgrades of Prisma ORM that change how hashes are computed, and only their instructions offer it, never an error or advice ([ADR 332](../../../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)).[^POS-22194]

[^POS-74780]: **POS-74780.** `db sign --force` signs a database whose change policy permits only migrations, and must override nothing else: it still checks that the database matches the contract, and changes no schema and no policy. *Applies to:* Every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-22194]: **POS-22194.** No error and no advice may offer `db sign --force`. *Applies to:* Every error, next action and output. Only the instructions for an upgrade that changes how hashes are computed offer it. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)


**The *data protection policy* has two settings, each with three levels:**[^POS-30974]

[^POS-30974]: **POS-30974.** The data protection policy of a database has the two settings `dataLoss` and `accessWidening`, and each has the level `forbidden`, `with-consent` or `permitted`. *Applies to:* Every target. A database and a ref file store the level with a prefix, such as `data-loss-forbidden` and `access-widening-with-consent`. `migration ref policy set` takes the short form. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)


- **`dataLoss`** covers operations that lose data, such as dropping a table or a column.[^POS-38796]
- **`accessWidening`** covers two operations on PostgreSQL: disabling row-level security on a table, and dropping a row-level security policy that the same migration doesn't replace.[^POS-54708] It doesn't cover a new row-level security policy, or one that replaces another of the same name, even if they let more people read or write rows.[^POS-13400] On the other targets, it covers nothing. In `db update`, the flag `--allow` consents to such an operation, as `--delete` does to a loss.

[^POS-38796]: **POS-38796.** An operation loses data if its class is `destructive`, such as one that drops a table or column or changes a column's type in a way that loses values. *Applies to:* Every operation of a plan or a recorded migration, on every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-54708]: **POS-54708.** Each target must decide from the structure of an operation, and never from its label, whether the setting `accessWidening` covers it. *Applies to:* Every operation of a plan or a recorded migration, except raw SQL and data transforms, whose content isn't read. On PostgreSQL, the setting covers the operations that disable row-level security or drop a row-level security policy that the same migration doesn't replace. On the other targets, it covers none. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-13400]: **POS-13400.** The setting `accessWidening` covers the removal of row-level security, and not every operation that lets more people read or write rows. *Applies to:* PostgreSQL. Dropping a row-level security policy counts even if it narrows access, unless a policy that the same migration creates, under the same name or generated prefix, is still there when the migration ends. Creating a row-level security policy, and replacing one by a looser one of the same name, don't count. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)


| Level | `db update` | `migration plan` | `db migrate` |
| --- | --- | --- | --- |
| `forbidden` | Refuses the change, even with `--delete` or `--allow`[^POS-79931] | Refuses it if `--to` names a ref that declares this level[^POS-29384] | Refuses a run that contains such a migration[^POS-79931] |
| `with-consent`, the default[^POS-74908] | Runs it only with consent, from a prompt or a flag such as `--delete`, also in an extension's migration[^POS-10944] | Asks about a loss, and never about access[^POS-70927] | Runs it[^POS-69727] |
| `permitted` | Runs it without a question[^POS-53894] | Asks about a loss even so, because it works offline and doesn't know the level of the database. Never asks about access[^POS-70927] | Runs it[^POS-69727] |

[^POS-79931]: **POS-79931.** Under the level `forbidden`, `db update` must refuse an operation that the setting covers, even with `--delete` or `--allow`, and `db migrate` must refuse a run that contains a migration with one. *Applies to:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. The level of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. A migration that copies the data elsewhere before it drops the original is refused, too: only `--rename`, or `--convert` in `migration plan`, avoids the loss. Raw SQL and a data transform count as a loss only if their recorded class is `destructive`, and never for `accessWidening`. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-29384]: **POS-29384.** `migration plan --to <ref>` must refuse to write a migration that the data protection policy declared by the ref forbids. *Applies to:* Settings that the ref declares, on every target.
[^POS-74908]: **POS-74908.** A database that records no level for `dataLoss` or `accessWidening` has the level `with-consent` for it. *Applies to:* Every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-10944]: **POS-10944.** Under the level `with-consent`, `db update` must have the user's consent to each operation that the setting covers before it runs anything. *Applies to:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)
[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Applies to:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. The command doesn't ask about operations that `accessWidening` covers, because the migration can be reviewed before it runs. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-69727]: **POS-69727.** Under the levels `with-consent` and `permitted`, `db migrate` runs a migration with operations that the setting covers, without a question. *Applies to:* The settings `dataLoss` and `accessWidening`, on every target, also for a loss that somebody wrote into the migration by hand, and for a change of access, about which `migration plan` doesn't ask. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-53894]: **POS-53894.** Under the level `permitted`, `db update` runs an operation that the setting covers without a question. *Applies to:* The settings `dataLoss` and `accessWidening`, on every target. *Why:* [Planning a migration](planning.md#what-the-planner-decides-asks-and-refuses)


A refusal is `MIGRATION.DATA_PROTECTION_FORBIDS`. In the database and in a ref file, a level has a prefix, such as `data-loss-forbidden`.[^POS-30974] `db init` isn't checked against this policy, because it only adds to the schema.[^POS-62694]

[^POS-62694]: **POS-62694.** `db init` isn't checked against the data protection policy, because it only adds to the schema. *Applies to:* Every target. If `accessWidening` ever covers creating a row-level security policy, `db init` must be checked, too.


**`db migrate` never asks,** because its operations could be reviewed before the run. So under `with-consent`, it runs what nobody was asked about: an operation that `accessWidening` covers, and a loss that somebody wrote into a migration by hand. Only `forbidden` stops these.[^POS-69727]

**Prisma doesn't read what raw SQL and data transforms do.** They count as a loss only if their recorded class is `destructive`, and never for `accessWidening`. So what they do can pass even under `forbidden`.[^POS-79931]

**Under `forbidden`, it doesn't help to copy the data first.** A migration that copies the data elsewhere and then drops the original is refused, too. Only a *[statement](../../glossary.md#statement-migration)* by which nothing is lost changes the outcome: `--rename`, or `--convert` for `migration plan`.[^POS-79931]

**A refusal happens before the first operation on the user's schema runs.**[^POS-35999] By then, the command may have brought the [Prisma contract space](../../glossary.md#prisma-contract-space) up to date.

[^POS-35999]: **POS-35999.** A command that refuses to change a database must do so before it runs the first operation on the user's schema. *Applies to:* Every command that changes a database, on every target, whatever the reason: a policy, a signature outside the migration graph, a migration whose files don't agree, or a capability that the server lacks. Prisma's own tables may have been brought up to date before. What a run finds only while it runs is a failure and no refusal. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)


## How the policies change

**A ref declares the policies its database should have.** [Refs](refs.md#who-changes-what-a-ref-declares) says how a person edits them. A command that gets this ref compares them with those of the database, and refuses with `MIGRATION.POLICY_MISMATCH` if they differ.[^POS-63024] A setting that the ref doesn't declare isn't compared, and the database keeps it. `migration status` only reports the difference.

[^POS-63024]: **POS-63024.** A command that gets a ref must refuse, before it runs anything, if a policy setting that the ref declares differs from the one that the database has. *Applies to:* `db migrate --to <ref>`, `db update --to <ref>`, their dry runs and a Composer deploy with a ref, unless `--permit-policy-change` is given. `migration status --to <ref>` only reports it. A setting that the ref doesn't declare isn't compared. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)


**Only a run with `--permit-policy-change` writes the ref's policies into the database,** and only once its other changes have succeeded.[^POS-96283] A deploy that did so without being told would override the very policy that it has to obey. A run with the flag is checked against the policies that the ref declares, and not against the old ones. If there is nothing else to change, it runs no operation, and writes the policies.[^POS-83068] On MongoDB, a run can still fail after it has written them, if it finds a change by another command.

[^POS-96283]: **POS-96283.** Only a run with `--permit-policy-change` may write the policies that a ref declares into the database, and only after its other changes have succeeded. *Applies to:* `db migrate`, `db update` and the control API, on every target. On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-83068]: **POS-83068.** If a run with `--permit-policy-change` has no migration or other change of the schema to make, it must run no operation, and write the policies. *Applies to:* `db migrate`, `db update` and the control API, on every target.


**There is no command such as `db policy set`,** which would change the policies without a deploy or a `db update` to a ref ([ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md#how-a-databases-policies-change) gives the reasons).[^POS-66362]

[^POS-66362]: **POS-66362.** Prisma 8 must not have a command of its own, such as `db policy set`, that changes the policies of a database without a deploy or `db update` to a ref. *Applies to:* Every target. `migration ref policy` changes only the file of a ref. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)


**No advice suggests a policy change,** not even to tighten it, or to ask the owner for it.[^POS-98072] Advice is every error, next action and output, and what the skill tells an agent to do. An agent that was just refused does whatever the error offers, and would so remove the protection that stopped it. So a refusal says how to correct the refused work, and a mismatch says to report it to whoever owns the database. If the user gave `--permit-policy-change`, advice that repeats their command repeats the flag, and never adds it.[^POS-56954] Only on an empty scratch database, for rehearsing a deploy, may the skill use the flag.[^POS-98072]

[^POS-98072]: **POS-98072.** No error, next action, command output or skill may suggest changing a policy of a database or a ref, not even to tighten it, and not to its owner either. *Applies to:* Everything that Prisma 8 tells a user or agent. Naming `migration ref policy` or `--permit-policy-change`, or describing what they do, counts as suggesting it, with four exceptions. Help and reference documentation, such as the README of the command line and the reference in the skill `prisma-8`, may describe both as facts, but not as an answer to a refusal. The skill may say that they are no way past a refusal, and may use the flag on an empty scratch database that is created to rehearse a deploy. And advice repeats the flag in a command to which the user gave it. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-56954]: **POS-56954.** Advice may print a command with `--permit-policy-change` only if the user gave this flag. *Applies to:* Every error, warning and next action. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)


**Reference describes the flag and the `migration ref policy` commands as facts,** and never as an answer to a refusal.[^POS-98072] Reference is the help, the README of the command line, these documents, and the part of the skill on ref files, which has to describe both.[^POS-42899] The help of `migration ref policy set` and `delete` also says that a refusal is no reason to change a policy.[^POS-75188] There is one exception: what these commands themselves print, their help included, never names `--permit-policy-change`.[^POS-50910]

[^POS-42899]: **POS-42899.** The published skill must describe the `migration ref policy` commands and the flag `--permit-policy-change`. *Applies to:* The skill `prisma-8`, as reference beside the format of a ref file, and never as an answer to a refusal. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-75188]: **POS-75188.** The help of `migration ref policy set` and `migration ref policy delete` must say that a refused deploy or plan is no reason to change the policies of a ref. *Applies to:* These two commands.
[^POS-50910]: **POS-50910.** Nothing that the `migration ref policy` commands print, including their help, may name `--permit-policy-change`. *Applies to:* `show`, `set` and `delete`, and the help of the group.


## What a dry run shows

CI asks what the deploy of a pull request will do:

```bash
prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_ONLY_URL"
```

The dry run lists the migrations that the deploy would run, in order, each with the contracts at which it starts and ends. If the deploy would be refused before its first operation, the dry run is refused with the same code.[^POS-79473] [Two exceptions](#what-a-dry-run-that-passes-doesnt-promise) are below.

[^POS-79473]: **POS-79473.** `db migrate --dry-run` must refuse, with the same error code, whatever `db migrate` would refuse before it runs its first operation. *Applies to:* Every target, with two exceptions. It doesn't check whether the server has the capabilities that the contract requires. And on a database whose Prisma tables are still where a release candidate kept them, it refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, although the run would succeed.


- **A dry run takes exactly the inputs of the run it previews,** besides `--config` and options for the output.[^POS-34633]
- **It writes nothing, takes no lock, and reads only Prisma's own tables.** So a role that may read nothing else is enough for CI.[^POS-35483] `migration status` needs even less. If the role may not read the policies, it shows that they couldn't be read, and reports the rest. This becomes a warning only if it needs them: to compare them with those of a ref, or for a finding.[^POS-63804]
- **It always reads the database, and has no `--from`.** This also holds for `migration status`.[^POS-66222] `db migrate` always starts where the database is, so a preview from another contract would show a run that can never happen. To see the migrations without a database, use `migration graph`. (`migration plan` and `migration new` do have a `--from`, because there it says where a new migration starts.)

[^POS-34633]: **POS-34633.** `db migrate --dry-run` must take exactly the inputs that `db migrate` takes, and no others. *Applies to:* Every option except `--config` and options for the output, such as `--json`.
[^POS-35483]: **POS-35483.** `db migrate --dry-run` must write nothing, take none of the locks that the run takes, and read only Prisma's own tables, so that a role that may read nothing else can run it. *Applies to:* Every target. *Why:* [ADR 364](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
[^POS-63804]: **POS-63804.** A command that doesn't use the policies must work with a role that may not read them. *Applies to:* Every command that needs no policies, such as `db verify`, and `migration status` unless one of its findings depends on them. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-66222]: **POS-66222.** `db migrate --dry-run` and `migration status` must read the database that they report on and start where it is, so they have no `--from` and there is no preview of a deploy without the database. *Applies to:* Every contract space, also in CI and for pull requests. `migration graph` shows the migrations without a database, and `migration plan` and `migration new` have a `--from`, because it says where a new migration starts. *Why:* [Declined features](../declined-features.md), [Declined features: Declined features](../declined-features.md#declined-features), [Migrations](../migrations.md#prisma-orm-reports-a-mistake-as-early-as-it-can-and-says-what-to-do-next)


### Why there is no preview without the database

Suppose that production has run two migrations with the [data invariants](../../glossary.md#invariant) `backfill-prices` and `normalize-emails`, and that the `production` ref requires both. A branch adds a migration with a third. A preview without the database could only take the contract that the ref on the main branch names, and assume a database at this contract without any data invariants. So it would require the first two again, find no migration on the way that provides them, and refuse a merge whose deploy would succeed. Only the database knows which contract and which data invariants its signature records. If a way appears to know both without the database, this decision should be looked at again.

An offline check for pull requests, from the ref on the main branch to the one on the branch, was wanted for CI that can't reach production. It would have to assume that the database has what the ref requires. But a ref says what a database should have, and not [what it has](refs.md#what-a-ref-says).

A preview for a new database, with `migration status --from @empty`, was turned down, too: it describes no database that exists, and `migration graph` shows which paths there are.

So a pull request check without access to production has no preview.[^POS-66222] The deploy itself is the check: before it runs a migration, it refuses whatever the dry run would refuse (except on [a release candidate's database](#what-a-dry-run-that-passes-doesnt-promise)), but only after the merge. A check with access holds a credential for production, which the code of the pull request can use. So run it only where this code is trusted, and not for pull requests from forks.

### What a dry run that passes doesn't promise

**A dry run that passes does not promise that the deploy succeeds.**[^POS-81650] The run finds some failures only while it runs: a check of an operation finds data that it doesn't expect, the database returns an error, or another command changes the database in between.

[^POS-81650]: **POS-81650.** Nothing may present a `db migrate --dry-run` that passes as a promise that the deploy succeeds. *Applies to:* Documentation, skills and command output. An operation's check, an error of the database or a change by another command can still stop the deploy.


**The dry run doesn't check whether the server has the capabilities that the contract requires.**[^POS-79473] The run does, and refuses with `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`. This check is part of each target's runner, and to make it without a run would take a new interface on every target.

**On a database of a release candidate, the dry run refuses although the run would succeed.**[^POS-79473] Release candidates kept Prisma's own tables in another place. The run moves them before it plans. The dry run may write nothing, so it refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, until the first command that changes the database has moved them.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

<!-- recall:end -->
