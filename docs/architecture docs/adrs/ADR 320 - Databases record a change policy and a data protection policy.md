---
type: ADR
title: "Databases record a change policy and a data protection policy"
description: "Each database records whether migrations, or `db update`, `db init` and `db sign`, may change it, and whether it may lose data or remove row-level security. Commands obey, except `db sign --force`. A ref declares the policies that its database should have. If they differ, the command refuses, and only `--permit-policy-change` writes the ref's policies. No error offers this flag unless the user gave it."
x-presents: [POS-51379, POS-86008, POS-74780, POS-63024, POS-96283, POS-56954]
x-belongs-to: "/design/subjects/migrations/changing-a-database.md"
x-concerns:
  - "/design/subjects/declined-features.md"
  - "/design/subjects/errors.md"
---

# ADR 320 — Databases record a change policy and a data protection policy

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Changing a database](../../design/subjects/migrations/changing-a-database.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-10-30

## Context

An agent believed that `db update` was only for local databases, and proposed resetting a shared development database whose data mattered. The text that it had read was wrong, and nothing in the tools contradicted it. A rule that exists only as prose is one that an agent short of ideas will walk past.

## Example

A team wants its production database to change only through reviewed migrations. It says so in production's ref file:

```json
// migrations/app/refs/production.json
{
  "formatVersion": 1,
  "hash": "4b1c…e09a",
  "invariants": [],
  "policies": { "change": ["migrate"] }
}
```

The database does not yet record that rule, so a deploy to the ref stops before it changes anything:

```text
$ prisma db migrate --to production --db $PROD
✘ [MIGRATION.POLICY_MISMATCH] The ref's policies differ from the database's
  why: production declares change: migrate; the database has change: migrate, reconcile.
→ Nothing runs while production declares policies that differ from the database's. Report the difference to whoever owns the database.
```

Whoever owns production applies the rule with explicit consent. From then on, `db update` refuses this database, whoever runs it and from whatever checkout:

```text
$ prisma db migrate --to production --permit-policy-change --db $PROD
✔ Policies updated: change: migrate

$ prisma db update --db $PROD
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db update may not move it.
→ Author a migration with prisma migration plan, then run it with prisma db migrate --db <url>.
```

## Decision

**Each database records two policies about itself,[^POS-51379] and every command that changes a database obeys them.**[^POS-86008]

[^POS-51379]: **POS-51379.** Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository. *Scope:* Every target. A ref only declares which policies its database should have.
[^POS-86008]: **POS-86008.** A command must refuse to change a database if the change policy doesn't permit the strategy that the command uses. *Scope:* `db migrate` and a Composer deploy need `migrate`. `db init`, `db update` and `db sign` need `reconcile`. A dry run is refused like the run itself. The error is `MIGRATION.CHANGE_POLICY_FORBIDS`. The policy of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. The only exception is `db sign --force` (POS-74780).


- The **change policy** names the strategies by which it may be changed: `migrate`, which runs the migrations on a path through the migration graph, and `reconcile`, which makes the live schema satisfy a contract directly.[^POS-19603] `db migrate` and a deploy with Prisma Composer, our deployment tool, need `migrate`. `db init`, `db update` and `db sign` need `reconcile`.[^POS-86008]
- The **data protection policy** has two settings, `dataLoss` and `accessWidening`, each with the level `forbidden`, `with-consent` or `permitted`.[^POS-30974]

[^POS-19603]: **POS-19603.** Prisma 8 must change a database's schema by one of two strategies only: `migrate` runs the migrations on a path through the migration graph, and `reconcile` plans the operations that make the live schema satisfy a contract, and runs them. *Scope:* The application's contract space, for every command, control API and deploy, on every target. The contract space of an extension is always changed by the extension's migrations. For the change policy, `db sign` counts as `reconcile`, although it changes no schema.
[^POS-30974]: **POS-30974.** The data protection policy of a database has the two settings `dataLoss` and `accessWidening`, and each has the level `forbidden`, `with-consent` or `permitted`. *Scope:* Every target. A database and a ref file store the level with a prefix, such as `data-loss-forbidden` and `access-widening-with-consent`. `migration ref policy set` takes the short form.


**A ref declares the policies that its database should have.** A command that is given a ref refuses to run if the two differ,[^POS-63024] and writes the ref's policies into the database only with `--permit-policy-change`.[^POS-96283]

[^POS-63024]: **POS-63024.** A command that gets a ref must refuse, before it runs anything, if a policy setting that the ref declares differs from the one that the database has. *Scope:* `db migrate --to <ref>`, `db update --to <ref>`, their dry runs and a Composer deploy with a ref, unless `--permit-policy-change` is given. The error is `MIGRATION.POLICY_MISMATCH`. `migration status --to <ref>` only reports it. A setting that the ref doesn't declare isn't compared.
[^POS-96283]: **POS-96283.** Only a run with `--permit-policy-change` may write the policies that a ref declares into the database, and only after its other changes have succeeded. *Scope:* `db migrate`, `db update` and the control API, on every target. On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay.


[The change policy and the data protection policy](../../design/subjects/migrations/policies.md#by-default-db-migrate-drops-a-table-without-asking) says what each command does under each level.

## The two policies

**Why the change policy.** A team that wants to control the schema changes of a database, above all to preserve its data, lets it permit only `migrate`. Then every change of the application's schema is a migration that can be reviewed before it runs. This is usual for production. No command knows whether a database is production, so the database has to record it.[^POS-96780] An extension's tables are always changed by the extension's migrations, under either strategy.

[^POS-96780]: **POS-96780.** Only the policies that a database records may say which changes are permitted on it, and never whether it is production. *Scope:* Every command that changes a database. Its URL, the name of its environment and its migration ledger play no part. With `--permit-policy-change`, the policies that the ref declares count.


**Why `db init` and `db sign` need `reconcile`.** `db init` changes the schema without a migration. `db sign` signs the database with whatever contract the schema satisfies, and this can take the database off its migration graph. `db sign --force` is the one exception.[^POS-74780] No error or advice offers it[^POS-22194] ([ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)).

[^POS-74780]: **POS-74780.** `db sign --force` signs a database whose change policy permits only migrations, and must override nothing else: it still checks that the database matches the contract, and changes no schema and no policy. *Scope:* Every target.
[^POS-22194]: **POS-22194.** No error and no advice may offer `db sign --force`. *Scope:* Every error, next action and output. Only the instructions for an upgrade that changes how hashes are computed offer it.


**Why there are two policies.** Every combination occurs:

| | Data must be kept | Data is disposable |
|---|---|---|
| **`migrate` only** | Production | A staging database refilled from fixtures |
| **`migrate` and `reconcile`** | A shared development database | A local or test database |

**What `dataLoss` covers:** operations of the class `destructive`, such as dropping a table or column, or changing a column's type in a way that loses values.[^POS-38796]

[^POS-38796]: **POS-38796.** An operation loses data if its class is `destructive`, such as one that drops a table or column or changes a column's type in a way that loses values. *Scope:* Every operation of a plan or a recorded migration, on every target.


**What `accessWidening` covers: the removal of row-level security.** On PostgreSQL, these are two operations: disabling row-level security on a table, and dropping a row-level security policy.[^POS-54708] Dropping one may narrow access instead of widening it, but nothing can tell which from the operation alone. So it counts in both cases, unless the same migration replaces the policy (see below).

[^POS-54708]: **POS-54708.** Each target must decide from the structure of an operation, and never from its label, whether the setting `accessWidening` covers it. *Scope:* Every operation of a plan or a recorded migration, except raw SQL and data transforms, whose content isn't read. On PostgreSQL, the setting covers the operations that disable row-level security or drop a row-level security policy that the same migration doesn't replace. On the other targets, it covers none.


**What `accessWidening` doesn't cover:**[^POS-13400] creating a row-level security policy, which can open rows to the roles that it names, and replacing one by another of the same name, which can be looser. So under `access-widening-forbidden`, a migration can still let more people read or write rows. On the other targets, no operation counts.

[^POS-13400]: **POS-13400.** The setting `accessWidening` covers the removal of row-level security, and not every operation that lets more people read or write rows. *Scope:* PostgreSQL. Dropping a row-level security policy counts even if it narrows access, unless a policy that the same migration creates, under the same name or generated prefix, is still there when the migration ends. Creating a row-level security policy, and replacing one by a looser one of the same name, don't count.


**Neither setting covers what raw SQL and data transforms do,** because their content is not read. They count as a loss only if their recorded class is `destructive`.[^POS-79931]

[^POS-79931]: **POS-79931.** Under the level `forbidden`, `db update` must refuse an operation that the setting covers, even with `--delete` or `--allow`, and `db migrate` must refuse a run that contains a migration with one. *Scope:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. The error is `MIGRATION.DATA_PROTECTION_FORBIDS`. The level of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. A migration that copies the data elsewhere before it drops the original is refused, too: only `--rename`, or `--convert` in `migration plan`, avoids the loss. Raw SQL and a data transform count as a loss only if their recorded class is `destructive`, and never for `accessWidening`.


**The defaults are how Prisma behaved before policies existed:** both strategies,[^POS-86363] and `with-consent` for both settings.[^POS-74908] So a database without policies can still be adopted with `db sign`, and a new one created with `db init`.

[^POS-86363]: **POS-86363.** A database that records no change policy permits both `migrate` and `reconcile`. *Scope:* Every target.
[^POS-74908]: **POS-74908.** A database that records no level for `dataLoss` or `accessWidening` has the level `with-consent` for it. *Scope:* Every target.


**What `with-consent` means for a migration.** `db migrate` runs a migration that loses data or removes row-level security without a question.[^POS-69727] For a loss that `migration plan` wrote, the consent was given then, because `migration plan` asks before it writes one.[^POS-70927] Nobody was asked about a loss that somebody wrote by hand, or about the removal of row-level security, for which `migration plan` doesn't ask. For these two, only the review of the migration stands between the author and the database. A team for which this isn't enough sets `forbidden`.

[^POS-69727]: **POS-69727.** Under the levels `with-consent` and `permitted`, `db migrate` runs a migration with operations that the setting covers, without a question. *Scope:* The settings `dataLoss` and `accessWidening`, on every target, also for a loss that somebody wrote into the migration by hand, and for a change of access, about which `migration plan` doesn't ask.
[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Scope:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. The command doesn't ask about operations that `accessWidening` covers, because the migration can be reviewed before it runs.


## Where the policies live

**The database records the policies in force,** in a table or collection of its own[^POS-92096] ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)). They hold for every contract space.[^POS-27439] A signature belongs to one contract space, so it is the wrong place for them.

[^POS-92096]: **POS-92096.** A database must store its policies in a table or collection of its own, and never in a contract signature. *Scope:* The `policies` column of the one row in `prisma.config` on PostgreSQL and in `prisma_config` on SQLite, MySQL and MariaDB, and the field of the one document in `prisma_config` on MongoDB.
[^POS-27439]: **POS-27439.** The policies of a database apply to every contract space that a command changes. *Scope:* Every target. The signature of an extension's contract space carries no policies. The one exception is POS-25785: `db init` and `db update` run the migrations of an extension also in a database that permits only `reconcile`.


**A ref declares the policies its database should have.** Each setting is optional, and one that is left out isn't compared.[^POS-60968] [Refs](../../design/subjects/migrations/refs.md#you-add-the-required-data-changes-and-policies-to-a-ref-yourself) says who changes them, and how.

[^POS-60968]: **POS-60968.** Every setting in the `policies` of a ref is optional, and a ref declares nothing about a setting that it leaves out. *Scope:* Every ref of the application.


A command that is connected to a database has to know its rules without a checkout of the repository.[^POS-51379] A plan that is made offline has to know the rules of the database that the ref describes. So both are needed.[^POS-955978]

[^POS-955978]: **POS-955978.** A ref must declare the policies of its database, too, because a plan that is made offline has to know them without the database. *Scope:* Every target. The policies in the database are in force, and the ref declares which ones it should have (POS-60968). The database itself has them as well (POS-51379).

**A policy change isn't written to the migration ledger,**[^POS-16083] the log of executed migrations and of runs of `db init` and `db update` ([ADR 228](ADR%20228%20-%20Migration%20apply%20ledger%20is%20a%20per-migration%20journal.md)). The history of the ref file records what was declared and when.

[^POS-16083]: **POS-16083.** A change of a database's policies must not be written to the migration ledger. *Scope:* Every target.


## How a database's policies change

**The consent is explicit,** because a command that took over the policies of whatever ref it is given would override the policy that it enforces: an agent with an edited ref, or a branch deploying to a shared database, would loosen it without anyone deciding to.

**The consent is a flag on the run, not a command of its own.**[^POS-66362] So a pipeline that runs `db migrate` can ship a reviewed change to the ref together with the migration that it allows. The run is checked against the ref's new policies. The flag needs a ref, and without one the command fails before it connects.[^POS-43589]

[^POS-66362]: **POS-66362.** Prisma 8 must not have a command of its own, such as `db policy set`, that changes the policies of a database without a deploy or `db update` to a ref. *Scope:* Every target. `migration ref policy` changes only the file of a ref.
[^POS-43589]: **POS-43589.** `--permit-policy-change` without a ref must fail before the command connects. *Scope:* `db migrate`, `db update` and the control API. A ref that declares no policies is accepted, and changes nothing.


**The policies are written only once the changes of the run have succeeded.** So a failed deploy never leaves a database with a loosened policy and none of the change that needed it. On SQL databases, a run that signs writes them in the same transaction as the application's signature,[^POS-56630] and on MongoDB, which has no transaction around a run, after it.[^POS-33283] A change that another process made since the check is never overridden: the run fails with `MIGRATION.CONCURRENT_CHANGE`.[^POS-81969] On MongoDB, it may have written its own policies by then, and they stay.

[^POS-56630]: **POS-56630.** New policies must be written in the same transaction as the contract signature of the application. *Scope:* PostgreSQL, SQLite, MySQL and MariaDB, in a run that writes this signature. A run that changes nothing but the policies writes only them. On PostgreSQL and SQLite this is the transaction of the whole run. On MySQL and MariaDB, the changes to the schema are committed by then.
[^POS-33283]: **POS-33283.** MongoDB must write new policies only after the last migration and the contract signature of the application. *Scope:* MongoDB, for a run that changes policies.
[^POS-81969]: **POS-81969.** A run must fail with `MIGRATION.CONCURRENT_CHANGE`, and never override the change, if another process has changed the policies since they were checked. *Scope:* Every target. A target with a lock compares them under the lock before it changes the first contract space. MongoDB has none, so it compares them before and again after its writes, and reports the change without being able to prevent it. The runner compares them again for this (POS-675846).


**A Composer deploy never gives the consent, but leaves every policy change to a person.**[^POS-90889] If the ref's policies differ, it fails, and changes nothing. Whoever administers the database then runs `db migrate --to <ref> --permit-policy-change` from the commit being deployed, because this run also applies the pending migrations.[^POS-927632] If the ref doesn't permit `migrate`, they use `db update` instead, and Composer can't deploy that database any more.

[^POS-90889]: **POS-90889.** A Composer deploy must never consent to a change of policies. *Scope:* Every deploy with Composer to a ref whose policies differ from the database's. A person runs `db migrate --to <ref> --permit-policy-change`, or `db update --to <ref> --permit-policy-change` if the ref doesn't permit `migrate`.
[^POS-927632]: **POS-927632.** A person who changes the policies of a database must start the run with `--permit-policy-change` from the commit that is to be deployed. *Scope:* `db migrate` and `db update` with a ref, on every target, because the run also brings the database to the contract of the ref. `db migrate` runs all pending migrations.


**No error or advice offers the flag, unless the user gave it in the command that is repeated.**[^POS-56954] [Nor does anything suggest changing a policy in another way.](../../design/subjects/migrations/policies.md#no-error-message-suggests-changing-a-policy)[^POS-98072] An agent that has run out of ideas acts on whatever an error offers it, and would loosen production's policy to get its deploy through. The command's help and the `prisma-8` skill describe the flag as reference.[^POS-42899]

[^POS-56954]: **POS-56954.** Advice may print a command with `--permit-policy-change` only if the user gave this flag. *Scope:* Every error, warning and next action.
[^POS-98072]: **POS-98072.** No error, next action, command output or skill may suggest changing a policy of a database or a ref, not even to tighten it, and not to its owner either. *Scope:* Everything that Prisma 8 tells a user or agent. Naming `migration ref policy` or `--permit-policy-change`, or describing what they do, counts as suggesting it, with four exceptions. Help and reference documentation, such as the README of the command line and the reference in the skill `prisma-8` (POS-42899), may describe both as facts, but not as an answer to a refusal. The skill may say that they are no way past a refusal, and may use the flag on an empty scratch database that is created to rehearse a deploy. And advice repeats the flag in a command to which the user gave it (POS-56954).
[^POS-42899]: **POS-42899.** The published skill must describe the `migration ref policy` commands and the flag `--permit-policy-change`. *Scope:* The skill `prisma-8`, as reference beside the format of a ref file, and never as an answer to a refusal.


## Consequences

- **The policies stop mistakes, not deliberate workarounds.** Anyone who can write the tables that record them, or who passes `--permit-policy-change` with an edited ref, can change them. A program other than Prisma isn't stopped at all.
- **`forbidden` can't be answered.** `--delete` and `--allow` don't permit the change, and a migration that copies the data elsewhere before it drops the original is refused, too.[^POS-79931] To drop data from such a database, its policy has to change first.
- **A refusal comes before the first operation on the user's schema.**[^POS-35999] The command has by then brought Prisma's own tables up to date, because the policies are read from them.
- **The error for a signature outside the migration graph gives the recovery that the change policy permits**[^POS-10450] ([ADR 307](ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)).
- **The framework owns the policies' stored form,** and targets only store and return the value.[^POS-20512] Commands read them through the one read of the database config, and never from a signature.[^POS-13027] So a command that doesn't need them works with a role that may not read them.[^POS-63804] One that does fails, and names where they are recorded.[^POS-49172]
- **What identifies the operations on row-level security in `ops.json` must not change,** because the target recognizes them there in migrations recorded earlier.[^POS-69213] The [Migration System page](../subsystems/7.%20Migration%20System.md#database-policies) says how.
- **Every command that writes a ref keeps the fields that it doesn't change.**[^POS-64511]
- Control policy ([ADR 224](ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)) is a different concept: it says whether Prisma may write a given database object.

[^POS-35999]: **POS-35999.** A command that refuses to change a database must do so before it runs the first operation on the user's schema. *Scope:* Every command that changes a database, on every target, whatever the reason: a policy, a signature outside the migration graph, a migration whose files don't agree, or a capability that the server lacks. Prisma's own tables may have been brought up to date before. What a run finds only while it runs is a failure and no refusal.
[^POS-10450]: **POS-10450.** If the database's signature names a contract that is not in the migration graph, the error must give the one way that the change policy permits: `db update` if it is permitted and can reach the target, or otherwise migrations that lead back into the graph. *Scope:* The application's contract space, in `db migrate`, its dry run and the warning of `migration status`. If the database is at the target already, the error asks for a migration that ends there, whatever the policy permits. For an extension, it asks for a version of the extension that has the contract. If an earlier release gave the contracts other hashes, it leads to the upgrade instructions. If the policies can't be read, it recommends no command.
[^POS-20512]: **POS-20512.** The framework defines the keys, parser, comparison and defaults of the policies, and a target only stores and returns the value that it is given. *Scope:* Every target.
[^POS-13027]: **POS-13027.** Commands must read the policies through the one read of the database's config, and never through a read of the signature. *Scope:* Every command on every target.
[^POS-63804]: **POS-63804.** A command that doesn't use the policies must work with a role that may not read them. *Scope:* Every command that needs no policies, such as `db verify`, and `migration status` unless one of its findings depends on them.
[^POS-49172]: **POS-49172.** A command that needs the policies must fail with an error that names where they are recorded if they are invalid or may not be read. *Scope:* `CONTRACT.DATABASE_POLICIES_CORRUPT` for invalid ones and `CONTRACT.DATABASE_POLICIES_READ_FAILED` for unreadable ones, unless the driver has a `DRIVER` code of its own for the failure. `migration status` warns instead: always if they are invalid, and if they are unreadable, only if a finding or its advice needs them. If a read that it needs fails with a `DRIVER` code, it fails, too.
[^POS-69213]: **POS-69213.** The ids of the operations that disable row-level security, drop, create or rename a policy, and the classes of the last two, are part of the recorded format and must not change. *Scope:* Operations in `ops.json` on PostgreSQL. `additive` is the class for creating a policy and `widening` for renaming one.
[^POS-64511]: **POS-64511.** A command that writes a ref must keep the fields `hash`, `invariants` and `policies` that it doesn't mean to change. *Scope:* Every command that writes a ref. A file with a field that the format doesn't define is refused.


## Alternatives considered

- **Better error and documentation text only.** Rejected, for the reason under "Context".
- **A single "protected" flag.** Rejected: it cannot describe a database whose data must be kept but which may be reconciled, such as a shared development database.
- **The contract signature names its ref, and the ref holds the rules,** as Rails records an environment name. Rejected: the rules could not be read without the repository.
- **A deploy that runs despite a mismatch and reports it as pending.** Rejected: the ref would stop describing its database, and plans made against it could be refused when applied.
- **Writing the new policies before the migrations run.** Rejected: on MongoDB a failed deploy would leave a loosened policy behind.
- **A ledger row for every policy change.** Rejected: the ledger's row shape has no upgrade path, and the ref file's history already records what was declared.
- **A separate `db policy set` command.** Rejected: a pipeline can only deploy, and a second way to change a policy is a second way around review.[^POS-66362]
- **The policies in the application space's signature, under `meta`,** as first built. Replaced on every target before `8.0.0`, because the tables could not be split afterwards.
