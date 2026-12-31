---
type: Subject Page
title: "The change policy and the data protection policy"
description: "How a team records in a database whether it may be changed only by migrations, and whether an operation may lose data or remove row-level security. What each command does under these policies, how a policy gets from a ref into the database, what the policies can't stop, and why no error suggests changing one. For example: by default, `db migrate` drops a table without a question. When migrations are the right way belongs to \"Changing a database\", and the file in which a ref declares policies to \"Refs\"."
x-belongs-to: /design/subjects/migrations.md
---

# The change policy and the data protection policy

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

The *[change policy](../../glossary.md#change-policy)* of a database says whether it may be changed by migrations, which can be reviewed, directly with commands such as `db update`, or in both ways.[^TRM-500067] Its *[data protection policy](../../glossary.md#data-protection-policy)* says whether an operation may run that loses data, or that removes row-level security.[^TRM-797021]

[^TRM-500067]: **TRM-500067.** **Change policy** The change policy of a database says by which strategies it may be changed: `migrate`, `reconcile` or both. *Explained in:* [Glossary](../../glossary.md#change-policy), [Changing a database](changing-a-database.md#use-migrations-where-changes-must-be-controlled-and-db-update-elsewhere)
[^TRM-797021]: **TRM-797021.** **Data protection policy** The data protection policy of a database says whether a change to it may lose data or remove row-level security. *Explained in:* [Glossary](../../glossary.md#data-protection-policy)

Every command that changes the database obeys the two policies[^POS-86008]. You have to record them in the database yourself, because Prisma ORM can't tell whether a database is production.[^ASM-727160]

[^POS-86008]: **POS-86008.** A command must refuse to change a database if the change policy doesn't permit the strategy that the command uses. *Scope:* `db migrate` and a Composer deploy need `migrate`. `db init`, `db update` and `db sign` need `reconcile`. A dry run is refused like the run itself. The error is `MIGRATION.CHANGE_POLICY_FORBIDS`. The policy of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. The only exception is `db sign --force` (POS-74780). *Explained in:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^ASM-727160]: **ASM-727160.** Prisma ORM can't know which database is production. *Explained in:* [Principles](../../principles.md#database-tools-must-be-safe-to-delegate-to-an-agent)

You protect production in two steps. First, declare the policies in the [ref](refs.md) `production`, and have the pull request reviewed:

```bash
prisma migration ref policy set production --change migrate
```

Then whoever is responsible for the database runs:

```bash
prisma db migrate --to production --permit-policy-change
```

From then on, only migrations can change production, and `db update` is refused there.[^POS-86008]

A migration can still drop a table, and the deploy [doesn't ask](#by-default-db-migrate-drops-a-table-without-asking).[^POS-69727] If a deploy must never lose data, add `--data-loss forbidden` to the first command, and `--access-widening forbidden` if it must never remove row-level security. This has a price: when you want to drop a column one day, you have to change the policy first.[^POS-79931]

[^POS-69727]: **POS-69727.** Under the levels `with-consent` and `permitted`, `db migrate` runs a migration with operations that the setting covers, without a question. *Scope:* The settings `dataLoss` and `accessWidening`, on every target, also for a loss that somebody wrote into the migration by hand, and for a change of access, about which `migration plan` doesn't ask. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-79931]: **POS-79931.** Under the level `forbidden`, `db update` must refuse an operation that the setting covers, even with `--delete` or `--allow`, and `db migrate` must refuse a run that contains a migration with one. *Scope:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. The error is `MIGRATION.DATA_PROTECTION_FORBIDS`. The level of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. A migration that copies the data elsewhere before it drops the original is refused, too: only `--rename`, or `--convert` in `migration plan`, avoids the loss. Raw SQL and a data transform count as a loss only if their recorded class is `destructive`, and never for `accessWidening`. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

The policies stop mistakes. They don't replace the review of the migrations, because [some losses can't be recognized](#the-data-protection-policy-covers-lost-data-and-removed-row-level-security). And they don't replace the access rights of the database, because [some people can get around them](#the-policies-stop-mistakes-and-dont-replace-access-rights).[^POS-939128]

[^POS-939128]: **POS-939128.** The policies of a database stop mistakes, and replace neither the review of a migration nor the access rights of the database. *Scope:* Every target. Whoever may write Prisma ORM's own tables, or may deploy, can change the policies, and other programs don't know them. *Explained in:* [Principles](../../principles.md#database-tools-must-be-safe-to-delegate-to-an-agent)

If a command has refused because of a policy, correct what you were about to do, and leave the policy alone. If the error says that the ref and the database have different policies, report it to whoever owns the database.[^POS-49880]

[^POS-49880]: **POS-49880.** If the policies of a database or a ref forbid something, the error must say how to correct the refused work, or, if this can't be done, to tell the owner of the database. *Scope:* The change policy and the data protection policy, in every command and in the control client. If the refused operation belongs to an extension, the error says to ask the extension's author for a version without it. If a ref declares other policies than the database records, the error names the difference and says to report it to the owner of the database. *Explained in:* [Errors](../errors.md#no-error-advises-resetting-a-database-or-changing-its-policies), [Running a migration](running.md#db-migrate-first-checks-the-files-the-migration-graph-and-the-database)

## Each database records its own policies

Each database records its two policies itself, and every command finds them there, also without the repository[^POS-51379] ([ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)). Neither the URL of a database nor the name of its environment says that it is production.[^POS-96780] A separate command for production would protect only those who choose the right one.[^POS-78044] And a rule in a document is easily passed over, by an agent as well as by a person.[^ASM-354302]

[^POS-51379]: **POS-51379.** Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository. *Scope:* Every target. A ref only declares which policies its database should have. *Explained in:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-96780]: **POS-96780.** Only the policies that a database records may say which changes are permitted on it, and never whether it is production. *Scope:* Every command that changes a database. Its URL, the name of its environment and its migration ledger play no part. With `--permit-policy-change`, the policies that the ref declares count. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-78044]: **POS-78044.** One command, `db migrate`, must run migrations in every environment, without a variant for development or for deploys, such as `migrate dev` or `migrate deploy`. *Scope:* Every command of Prisma 8. The database and the contract to reach differ between environments, and not the command. *Explained in:* [Migrations](../migrations.md#each-database-can-record-which-changes-it-allows)
[^ASM-354302]: **ASM-354302.** A rule that stands only in a document is easily passed over, by a person as well as by an agent.

There are two policies because they answer two questions, and all four combinations occur.[^POS-878904] Once each database has recorded its own, development databases can be changed automatically, while production, and staging if the team decides so, change only after a review:[^POS-686154]

[^POS-878904]: **POS-878904.** The change policy and the data protection policy must be separate, so that each can be set without the other. *Scope:* Every database and every ref. All four combinations occur: for example, the data of a shared development database must be kept, although `db update` may change its schema.
[^POS-686154]: **POS-686154.** A production database, and a staging database if the team decides so, is meant to be changed only under strict guardrails and with a person's approval, and a development database automatically. *Scope:* Every target. The team decides it for each database, by recording policies there. *Explained in:* [Principles](../../principles.md#database-tools-must-be-safe-to-delegate-to-an-agent)

| | The data must be kept | The data can be lost |
| --- | --- | --- |
| **Only migrations** | Production | A staging database that is filled again from test data |
| **Also `db update`** | A database that a team shares for development. `db update` asks before it loses data there[^POS-10944] | Your own database |

[^POS-10944]: **POS-10944.** Under the level `with-consent`, `db update` must have the user's consent to each operation that the setting covers before it runs anything. *Scope:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails. *Explained in:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)

A database in which nothing is recorded can be changed in both ways[^POS-86363], and `db update` asks before it loses data or removes row-level security.[^POS-74908]

[^POS-86363]: **POS-86363.** A database that records no change policy permits both `migrate` and `reconcile`. *Scope:* Every target. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-74908]: **POS-74908.** A database that records no level for `dataLoss` or `accessWidening` has the level `with-consent` for it. *Scope:* Every target. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

The policies cover the whole database, also the migrations of extensions.[^POS-27439] A command that doesn't use the policies, such as `db verify`, works with a role that may not read them.[^POS-63804]

[^POS-27439]: **POS-27439.** The policies of a database apply to every contract space that a command changes. *Scope:* Every target. The signature of an extension's contract space carries no policies. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-63804]: **POS-63804.** A command that doesn't use the policies must work with a role that may not read them. *Scope:* Every command that needs no policies, such as `db verify`, and `migration status` unless one of its findings depends on them. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

## The change policy allows migrations, `db update`, or both

The change policy contains `migrate`, `reconcile` or both, the names of the [two ways to change a database](changing-a-database.md#use-migrations-where-changes-must-be-controlled-and-db-update-elsewhere).[^POS-19603] `migrate` allows migrations: `db migrate` needs it, and so does a deploy with Prisma Composer, our deployment tool. `reconcile` allows direct changes: `db update`, `db init` and `db sign` need it.[^POS-86008]

[^POS-19603]: **POS-19603.** Prisma 8 must change a database's schema by one of two strategies only: `migrate` runs the migrations on a path through the migration graph, and `reconcile` plans the operations that make the live schema satisfy a contract, and runs them. *Scope:* The application's contract space, for every command, control API and deploy, on every target. The contract space of an extension is always changed by the extension's migrations. For the change policy, `db sign` counts as `reconcile`, although it changes no schema. *Explained in:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

`db sign` needs `reconcile` although it changes no table.[^POS-86008] It signs the database with whatever contract this satisfies, also one at which no migration starts or ends, and then `db migrate` could no longer change this database. `db sign` goes by the policy that the database records. It has no flag with which it could write another one from a ref into the database.[^POS-744732]

[^POS-744732]: **POS-744732.** `db sign` must go by the change policy that the database records, and have no flag with which it could write the policies of a ref into the database. *Scope:* Every target. `db sign --force` overrides the change policy, and changes none.

A command that isn't allowed is refused with `MIGRATION.CHANGE_POLICY_FORBIDS`, also in a dry run[^POS-86008], and the message names the way that is allowed. In production, you plan a migration.[^POS-79018] On a database that allows only `reconcile`, you use `db update`.[^POS-838862]

[^POS-79018]: **POS-79018.** If the change policy permits only migrations, the error of `db update`, `db init` or `db sign` must advise to change the database with `db migrate`, after writing a migration if none leads to the target yet. *Scope:* A database whose change policy permits `migrate` and not `reconcile`. The migration is planned with `migration plan`, or written by hand if the database is at the target and lacks only data changes. If migrations in the repository already lead to the target, the error advises only `db migrate`. If they start at the empty contract and the database has no signature, it advises `db migrate` only for an empty database, and says to report any other to its owner. If the database is already at the target and lacks nothing, it advises no command. *Explained in:* [Errors](../errors.md#no-error-advises-resetting-a-database-or-changing-its-policies)
[^POS-838862]: **POS-838862.** If the change policy permits only `reconcile`, the error of `db migrate` must name `db update` as the way that is permitted. *Scope:* Every target, also in a dry run.

`db sign --force` signs a database in spite of its change policy. It overrides nothing else. It still checks that the schema satisfies the contract, and changes neither the schema nor a policy.[^POS-74780] It exists for upgrades of Prisma ORM that change how hashes are computed, and only their instructions offer it.[^POS-22194]

[^POS-74780]: **POS-74780.** `db sign --force` signs a database whose change policy permits only migrations, and must override nothing else: it still checks that the database matches the contract, and changes no schema and no policy. *Scope:* Every target. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-22194]: **POS-22194.** No error and no advice may offer `db sign --force`. *Scope:* Every error, next action and output. Only the instructions for an upgrade that changes how hashes are computed offer it. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

## The data protection policy covers lost data and removed row-level security

The data protection policy has two settings, `dataLoss` for the loss of data and `accessWidening` for the removal of row-level security.[^POS-30974] `dataLoss` covers the operations of the [class](planning.md#an-operations-class-says-whether-it-can-lose-data) `destructive`, such as one that drops a table.[^POS-38796]

[^POS-30974]: **POS-30974.** The data protection policy of a database has the two settings `dataLoss` and `accessWidening`, and each has the level `forbidden`, `with-consent` or `permitted`. *Scope:* Every target. A database and a ref file store the level with a prefix, such as `data-loss-forbidden` and `access-widening-with-consent`. `migration ref policy set` takes the short form. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-38796]: **POS-38796.** An operation loses data if its class is `destructive`, such as one that drops a table or column or changes a column's type in a way that loses values. *Scope:* Every operation of a plan or a recorded migration, on every target. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

`accessWidening` covers two operations on PostgreSQL: disabling row-level security on a table, and dropping a row-level security policy that the same migration doesn't replace. Without this row-level security policy, more people may see the rows, or fewer. The operation doesn't show which, so it counts in both cases.[^POS-13400] On other databases, this setting covers nothing. Whether an operation changes access is decided by what it does, and never by a label that somebody has given it.[^POS-54708]

[^POS-13400]: **POS-13400.** The setting `accessWidening` covers the removal of row-level security, and not every operation that lets more people read or write rows. *Scope:* PostgreSQL. Dropping a row-level security policy counts even if it narrows access, unless a policy that the same migration creates, under the same name or generated prefix, is still there when the migration ends. Creating a row-level security policy, and replacing one by a looser one of the same name, don't count. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-54708]: **POS-54708.** Each target must decide from the structure of an operation, and never from its label, whether the setting `accessWidening` covers it. *Scope:* Every operation of a plan or a recorded migration, except raw SQL and data transforms, whose content isn't read. On PostgreSQL, the setting covers the operations that disable row-level security or drop a row-level security policy that the same migration doesn't replace. On the other targets, it covers none. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

The policy lets some changes pass, and only the review can find them:[^POS-101603]

[^POS-101603]: **POS-101603.** Whoever reviews a migration has to look for what nobody was asked about: the removal of row-level security, a new or looser row-level security policy, and whatever somebody has written by hand. *Scope:* Every migration. `migration plan` and `db migrate` ask about none of it, and the data protection policy lets a new or looser row-level security policy pass even if more people then see the rows. Written by hand can be an operation that drops something. It can also be raw SQL or a change of data, which Prisma ORM doesn't read, so that not even the level `forbidden` recognizes what they destroy. *Explained in:* [Principles](../../principles.md#database-tools-must-be-safe-to-delegate-to-an-agent), [Migrations](../migrations.md#each-database-can-record-which-changes-it-allows)

- a new row-level security policy, or a looser one that replaces another, even if it lets more people see the rows[^POS-13400]
- whatever somebody has written as raw SQL or as a change of data. Prisma ORM doesn't read it. It counts as a loss only if its author has given it the class `destructive`, and never as a removal of row-level security[^POS-79931]

The *control policy* in a contract is not one of these policies. It says whether Prisma ORM may change a certain table at all.[^POS-90784]

[^POS-90784]: **POS-90784.** A plan must change only what the control policy of the contract says that Prisma manages. *Scope:* Every target, in `migration plan`, `db init` and `db update`. The policy `tolerated` allows to create a missing table, enum or schema, and never to change an existing one. *Explained in:* [Data contract](../data-contract.md#the-contract-is-data-and-contains-no-code), [Changing a database](changing-a-database.md#db-update-can-drop-tables-that-the-contract-doesnt-list)

## By default, `db migrate` drops a table without asking

`db migrate` runs a migration without asking, because your team can review it beforehand.[^POS-69727] It never asks, whatever the level of the data protection policy, although the default level is called `with-consent`.[^POS-74908] Each of the two settings has one of three levels:[^POS-30974]

| Level | `db update` | `migration plan` | `db migrate` |
| --- | --- | --- | --- |
| `forbidden` | Refuses | Asks about a loss. Refuses, if you pass `--to` with a ref that declares this level[^POS-29384] | Refuses[^POS-79931] |
| `with-consent` | Asks.[^POS-10944] `--delete Coupon` consents to a loss, and each `--allow Parcel` to one operation that removes row-level security from this model[^POS-21214] | Asks about a loss[^POS-70927] | Runs it[^POS-69727] |
| `permitted` | Runs it[^POS-53894] | Asks about a loss | Runs it |

[^POS-29384]: **POS-29384.** `migration plan --to <ref>` must refuse to write a migration that the data protection policy declared by the ref forbids. *Scope:* Settings that the ref declares, on every target. *Explained in:* [Glossary](../../glossary.md#data-protection-policy)
[^POS-21214]: **POS-21214.** Each `--allow` must consent to a single operation that the setting `accessWidening` covers, on the model that it names. *Scope:* `db update`, the only command that takes this flag. If two such operations concern one model, the flag is needed twice. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [What a script can rely on](../command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Scope:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. The command doesn't ask about operations that `accessWidening` covers, because the migration can be reviewed before it runs. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-53894]: **POS-53894.** Under the level `permitted`, `db update` runs an operation that the setting covers without a question. *Scope:* The settings `dataLoss` and `accessWidening`, on every target. *Explained in:* [Glossary](../../glossary.md#data-protection-policy), [Principles](../../principles.md#database-tools-must-be-safe-to-delegate-to-an-agent), [Changing a database: `db update` can drop tables that the contract doesn't list](changing-a-database.md#db-update-can-drop-tables-that-the-contract-doesnt-list), [Changing a database: You can bring a database back into the migration graph without a reset](changing-a-database.md#you-can-bring-a-database-back-into-the-migration-graph-without-a-reset)

Under `with-consent`, everything depends on the review of the migration:

- The migration `tidy_parcels` in [Planning a migration](planning.md) drops the table `Coupon`. Its author consented when `migration plan` asked.[^POS-70927]
- Somebody writes an operation by hand that drops a table. Nobody was asked.[^POS-69727]
- A migration disables row-level security on the table of parcels. Nobody was asked either, because `migration plan` leaves this to the review.[^POS-77925]

[^POS-77925]: **POS-77925.** `migration plan` must not take `--allow`, because the migration that it writes can be reviewed before it runs. *Scope:* `migration plan`. `db update` takes the flag. *Explained in:* [What a script can rely on](../command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags), [Writing a command](../command-line/writing-a-command.md#a-command-normally-asks-before-it-loses-data-or-removes-row-level-security)

Only `forbidden` stops such operations in a deploy, as far as Prisma ORM recognizes them.[^POS-79931] Each setting is for its own kind. If you forbid only the loss of data, row-level security can still be removed.

Consent doesn't help under `forbidden`, and the command is refused with `MIGRATION.DATA_PROTECTION_FORBIDS`. Nor does it help to copy the data elsewhere first, because the original is still dropped.[^POS-79931] A plan passes only if Prisma ORM sees no loss in it. If a field was meant to be renamed, say so with `--rename`.[^POS-58516] If its type changes, `migration plan --convert` lets the author write the conversion. But Prisma ORM doesn't check whether this conversion keeps the values. The reviewer has to.[^POS-736470]

[^POS-58516]: **POS-58516.** If a change between two contracts could mean several things, the user must say which on the command line, and never in the contract. *Scope:* Every contract source, on every target. In a terminal, the command asks, and the answer counts like the flag. `db update` doesn't ask about a loss of data that the database permits (POS-53894), and then plans a drop and a create if no statement says otherwise. On MongoDB, a model that neither its name nor a statement pairs is taken for the one that had the same collection. *Explained in:* [Glossary](../../glossary.md#statement-migration), [Principles](../../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Data contract: The contract is data, and contains no code](../data-contract.md#the-contract-is-data-and-contains-no-code), [Data contract: If the storage hash stays the same, no table has to change](../data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change), [Migrations](../migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration)
[^POS-736470]: **POS-736470.** Prisma ORM doesn't check whether a conversion that somebody has written into a migration keeps the values, so whoever reviews the migration has to. *Scope:* Every conversion that `migration plan --convert` leaves to the author, on every target. It also passes under `forbidden`.

`db init` isn't checked for data protection, because it only adds to the schema.[^POS-62694]

[^POS-62694]: **POS-62694.** `db init` isn't checked against the data protection policy, because it only adds to the schema. *Scope:* Every target. If `accessWidening` ever covers creating a row-level security policy, `db init` must be checked, too.

## A changed policy takes effect in a database only with `--permit-policy-change`

Without `--permit-policy-change`, a command refuses with `MIGRATION.POLICY_MISMATCH` if the policies of the ref differ from those that the database has. The two can differ because the ref says which policies its database should have, and the database records those that it has.[^POS-51379] The refusal applies to `db migrate --to production`, `db update --to production`, their dry runs, and a deploy with Prisma Composer. `migration status` only reports the difference.[^POS-63024] If the ref says nothing about a setting, it isn't compared, and the database keeps what it has.[^POS-60968]

[^POS-63024]: **POS-63024.** A command that gets a ref must refuse, before it runs anything, if a policy setting that the ref declares differs from the one that the database has. *Scope:* `db migrate --to <ref>`, `db update --to <ref>`, their dry runs and a Composer deploy with a ref, unless `--permit-policy-change` is given. The error is `MIGRATION.POLICY_MISMATCH`. `migration status --to <ref>` only reports it. A setting that the ref doesn't declare isn't compared. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-60968]: **POS-60968.** Every setting in the `policies` of a ref is optional, and a ref declares nothing about a setting that it leaves out. *Scope:* Every ref of the application. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

A deploy doesn't take over the policies of the ref by itself, because they are there to stop a deploy. An agent with an edited ref, or a branch that somebody deploys to a shared database, would loosen the protection, and nobody would have decided that. So whoever runs the deploy has to say it, with `--permit-policy-change`.[^POS-96283] The flag needs a ref in `--to`. Without one, the command fails, because only a ref declares policies.[^POS-43589]

[^POS-96283]: **POS-96283.** Only a run with `--permit-policy-change` may write the policies that a ref declares into the database, and only after its other changes have succeeded. *Scope:* `db migrate`, `db update` and the control API, on every target. On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-43589]: **POS-43589.** `--permit-policy-change` without a ref must fail before the command connects. *Scope:* `db migrate`, `db update` and the control API. A ref that declares no policies is accepted, and changes nothing. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

The run with the flag checks its migrations against the policies of the ref.[^POS-86008] If one of them breaks these policies, the run is refused, and the database keeps the old ones.[^POS-79931] Otherwise, the run brings the database to the contract of the ref, like any deploy, and writes the policies at the very end.[^POS-96283] If they were written first and the run then failed, the database would be left with a looser policy, and without the change for which it was loosened. On MongoDB, a run can fail even after it has written them, and then they stay.[^POS-33283] If there is nothing else to change, the run writes only the policies.[^POS-83068] The [ledger](../../glossary.md#ledger) has no entry for this, because it records migrations.[^POS-16083] The history of the ref in Git shows which policies were declared, and when.

[^POS-33283]: **POS-33283.** MongoDB must write new policies only after the last migration and the contract signature of the application. *Scope:* MongoDB, for a run that changes policies. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-83068]: **POS-83068.** If a run with `--permit-policy-change` has no migration or other change of the schema to make, it must run no operation, and write the policies. *Scope:* `db migrate`, `db update` and the control API, on every target.
[^POS-16083]: **POS-16083.** A change of a database's policies must not be written to the migration ledger. *Scope:* Every target. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

Other deploys to the ref are refused until somebody has made this run.[^POS-63024] Start it from the commit that is to be deployed, because it also runs all pending migrations.[^POS-927632] Prisma Composer never passes the flag, so there somebody has to make the run by hand. If the ref no longer allows `migrate`, use `db update --to production --permit-policy-change`. Prisma Composer can't deploy to this database afterwards.[^POS-90889]

[^POS-927632]: **POS-927632.** A person who changes the policies of a database must start the run with `--permit-policy-change` from the commit that is to be deployed. *Scope:* `db migrate` and `db update` with a ref, on every target, because the run also brings the database to the contract of the ref. `db migrate` runs all pending migrations. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-90889]: **POS-90889.** A Composer deploy must never consent to a change of policies. *Scope:* Every deploy with Composer to a ref whose policies differ from the database's. A person runs `db migrate --to <ref> --permit-policy-change`, or `db update --to <ref> --permit-policy-change` if the ref doesn't permit `migrate`. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

A team that has forbidden every loss can still drop a table for good. One pull request loosens the policy in the ref and contains the migration. Both are reviewed together, and one run brings both into the database. There is no command that changes only the policies of a database, because a team could then change them without the pull request.[^POS-66362] The looser policy stays until a later pull request and another such run tighten it again.[^POS-592180]

[^POS-66362]: **POS-66362.** Prisma 8 must not have a command of its own, such as `db policy set`, that changes the policies of a database without a deploy or `db update` to a ref. *Scope:* Every target. `migration ref policy` changes only the file of a ref. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-592180]: **POS-592180.** A policy that was loosened must stay loosened until a later run with `--permit-policy-change` tightens it. *Scope:* Every target. A database doesn't return to its earlier policy after the run for which it was loosened.

## The policies stop mistakes, and don't replace access rights

The policies stop a mistake: somebody has taken the wrong connection, or an agent tries the next command that comes to its mind.[^POS-939128]

Some people can get around the policies. Whoever may write the tables in which Prisma ORM keeps its records can change the policies there. Whoever may deploy can edit a ref and pass the flag. And other programs, such as `psql`, don't know the policies at all.[^POS-939128]

## No error message suggests changing a policy

No error, output or skill of Prisma ORM suggests that anybody change a policy, not even to a stricter one, and not even the owner of the database. It doesn't matter whether the text names a command or only describes what it does.[^POS-98072] An agent does what an error message offers.[^ASM-930728] Suppose that its deploy is refused, because a migration drops a column in production. If the message said how to loosen the policy, the agent would do that next, and the column would be gone.

[^POS-98072]: **POS-98072.** No error, next action, command output or skill may suggest changing a policy of a database or a ref, not even to tighten it, and not to its owner either. *Scope:* Everything that Prisma 8 tells a user or agent. Naming `migration ref policy` or `--permit-policy-change`, or describing what they do, counts as suggesting it, with four exceptions. Help and reference documentation, such as the README of the command line and the reference in the skill `prisma-8` (POS-42899), may describe both as facts, but not as an answer to a refusal. The skill may say that they are no way past a refusal, and may use the flag on an empty scratch database that is created to rehearse a deploy. And advice repeats the flag in a command to which the user gave it (POS-56954). *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^ASM-930728]: **ASM-930728.** A software agent does what a message says. *Explained in:* [Principles](../../principles.md#database-tools-must-be-safe-to-delegate-to-an-agent), [Migrations](../migrations.md#prisma-orm-reports-mistakes-early-and-says-what-to-do-next), [Refs](refs.md#db-migrate-refuses-if-it-would-leave-out-a-required-data-change), [Running a migration](running.md#db-migrate-first-checks-the-files-the-migration-graph-and-the-database)

The message speaks about the work that was refused. If the column was only renamed, `--rename` says so. If it was meant to go, that is for the team to decide. And if the ref and the database have different policies, the message states the difference, and says to report it to whoever owns the database ([ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)).[^POS-49880]

The commands and the flag are described where somebody looks them up: in the help, the README, the skill and these pages[^POS-42899], but not as an answer to a refusal. The skill, our instructions for agents, may also use the flag to rehearse a deploy on an empty scratch database.[^POS-98072] When a message repeats your command, it keeps the flag if you had passed it, and never adds it.[^POS-56954] The `migration ref policy` commands never mention the flag[^POS-50910], and the help of `set` and `delete` says that a refusal is no reason to change a policy.[^POS-75188]

[^POS-42899]: **POS-42899.** The published skill must describe the `migration ref policy` commands and the flag `--permit-policy-change`. *Scope:* The skill `prisma-8`, as reference beside the format of a ref file, and never as an answer to a refusal. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-56954]: **POS-56954.** Advice may print a command with `--permit-policy-change` only if the user gave this flag. *Scope:* Every error, warning and next action. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-50910]: **POS-50910.** Nothing that the `migration ref policy` commands print, including their help, may name `--permit-policy-change`. *Scope:* `show`, `set` and `delete`, and the help of the group.
[^POS-75188]: **POS-75188.** The help of `migration ref policy set` and `migration ref policy delete` must say that a refused deploy or plan is no reason to change the policies of a ref. *Scope:* These two commands.
