---
type: Subject Page
title: "Changing a database"
description: "The two ways to change a database's schema: running migrations with `db migrate`, or making the schema satisfy a contract directly with `db update`. When to use which, the policies in which a database records what it permits, and what a dry run shows and doesn't promise. For example: `db update` refuses a database that permits only migrations. Which contract an environment should have belongs to \"Refs\", and how one migration is applied to \"Migrations\"."
x-presents: [POS-19603, POS-86008]
---

# Changing a database

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

Prisma 8 changes a database's schema in one of two ways. `db migrate` runs migrations. `db update` compares the schema with a contract and changes it directly, without a migration.[^POS-19603] Each database records which of the two ways may be used on it, and whether a change may lose data.[^POS-51379]

[^POS-19603]: **POS-19603.** Prisma 8 must change a database's schema in one of two ways only: `migrate` runs the migrations on a path through the migration graph, and `reconcile` plans the operations that make the live schema satisfy a contract, and runs them. *Applies to:* The application's contract space, for every command, control API and deploy, on every target. The contract space of an extension is always changed by the extension's migrations. For the change policy, `db sign` counts as `reconcile`, although it changes no schema. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-51379]: **POS-51379.** Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository. *Applies to:* Every target. A ref only declares which policies its database should have. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

## The two ways

| Way | What happens | Commands |
| --- | --- | --- |
| `migrate` | Finds a path through the migration graph, from the contract that the database's signature names to the target, and runs the migrations on it | `db migrate`, and a deploy with Prisma Composer, our deployment tool |
| `reconcile` | Compares the live schema with a contract, plans the operations that are necessary to make the schema satisfy the contract, runs them, and signs the database with this contract | `db update`. `db init` does the same with operations that only add to the schema, and fails if the contract needs others.[^POS-38172] `db sign` runs no operation: it checks that the schema satisfies the contract, and signs |

[^POS-38172]: **POS-38172.** `db init` must run only operations that add to the schema, and fail if the contract needs any other. *Applies to:* Every run of `db init`, on every target, also for the migrations of an extension. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**Migrations are for databases whose schema changes have to be controlled, above all to preserve the data while the schema changes.** The operations of a migration stand in the repository before they run, so a team can review them and try them on a copy of the data. A migration can also say what happens to the data: how the values of a field are converted when its type changes, or which value the existing rows get in a field that becomes required. `db update` can't do that, because it plans its operations when it runs, and has no file in which somebody could write this down. So it refuses `--backfill`, and `--convert` of a field, and names the `migration plan` to run instead.

**`db update` is the quick way where nobody needs this control,** for example while a schema is still changing every hour. It isn't only for local databases or for development: it runs on every database whose change policy permits it, shared or not.[^POS-76903] It does much the same as `db push` in Prisma 7.

[^POS-76903]: **POS-76903.** No text may call `db update` a command for local databases or development only. *Applies to:* Documents, skills, help and messages, on every target. It runs on every database whose change policy permits `reconcile`, shared or not. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)

**`db update` neither reads the migration graph nor writes a migration.**[^POS-40320] It plans from the live schema, whatever contract the signature names.[^POS-69522] So it also corrects drift, such as a column that somebody dropped by hand. The contract that the signature names still helps `db update`, if the repository has a snapshot of it:

[^POS-40320]: **POS-40320.** `db update` must plan its changes from the live database, and neither walk the migration graph nor write a migration. *Applies to:* The application's contract space, on every target. The rule doesn't hold for the contract space of an extension, which `db update` changes by the extension's migrations.
[^POS-69522]: **POS-69522.** `db update` must not refuse a database because of the contract that its signature names, also if that contract is not in the migration graph. *Applies to:* The application's signature in every database whose change policy permits `reconcile`, on every target. An extension's signature has to be in the graph of the extension. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)

- It can say what would be lost in the contract's own terms.
- On PostgreSQL, SQLite and MongoDB, it can recognize what was renamed.
- On PostgreSQL, it drops a schema in which this contract has tables, if no contract declares the schema any more. It asks about the tables first, as about any loss, and never drops `public`. Without the snapshot, it leaves such a schema alone.

**These rules concern the [contract space](../migrations.md#the-model) of the application.** The contract space of an extension is changed only by the extension's migrations, so `db init` and `db update` run those, too, even on a database that permits only `reconcile`.[^POS-25785] For this, the signature of the extension has to name a contract in the extension's own graph. Both commands also limit which classes of operations they run: `db init` only those that add to the schema,[^POS-38172] and `db update` none of the class `data`, such as data transforms. An extension's migration with another operation fails with `MIGRATION.POLICY_VIOLATION`, and only `db migrate` can run it. On MySQL, MariaDB and MongoDB, extensions that came before it have then been changed and signed already.

[^POS-25785]: **POS-25785.** The contract space of an extension must be changed only by the migrations that the extension brings, up to its newest contract. *Applies to:* `db migrate`, `db init` and `db update`. The last two do so also if the change policy permits only `reconcile`, but refuse a migration with an operation of a class that they don't allow: `db init` allows only additive ones, and `db update` none of the class `data`, such as data transforms. An extension that ships no migrations, because Prisma changes nothing that it declares, is only signed. *Why:* [Migrations](../migrations.md#the-model)

## Which changes a database allows

A database records two policies about itself, so that a command knows them without the repository ([ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)).[^POS-51379]

**The *change policy* says which of the two ways may be used:** `migrate`, `reconcile` or both. A command that uses a way which the policy doesn't permit refuses to run.[^POS-86008] A database that records no change policy permits both.[^POS-86363]

[^POS-86008]: **POS-86008.** A command must refuse to change a database if the change policy doesn't permit the way that the command uses. *Applies to:* `db migrate` and a Composer deploy need `migrate`. `db init`, `db update`, their dry runs and `db sign` need `reconcile`. The policy of the database counts, or with `--permit-policy-change` the one that the ref declares. The only exception is `db sign --force`. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-86363]: **POS-86363.** A database that records no change policy permits both `migrate` and `reconcile`. *Applies to:* Every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**Only the recorded policies say which changes are permitted, and not whether the database is production.**[^POS-96780] No command knows that: neither the URL nor the name of the environment plays a part. So `db update` runs on a production database like on any other, until somebody records the change policy `migrate` there. The [ledger](../../glossary.md#ledger), in which a database logs the changes that were made to it, plays no part, either.

[^POS-96780]: **POS-96780.** Only the policies that a database records may say which changes are permitted on it, and never whether it is production. *Applies to:* Every command that changes a database. Its URL, the name of its environment and its migration ledger play no part. With `--permit-policy-change`, the policies that the ref declares count. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**The *data protection policy* has two settings,** `dataLoss` for operations that lose data, and `accessWidening` for operations that change who can read or write rows. Each has one of three levels.[^POS-30974] `with-consent` is the default.[^POS-74908]

[^POS-30974]: **POS-30974.** The data protection policy of a database has the two settings `dataLoss` and `accessWidening`, and each has the level `forbidden`, `with-consent` or `permitted`. *Applies to:* Every target. A database and a ref file store the level with a prefix, such as `data-loss-forbidden` and `access-widening-with-consent`. `migration ref policy set` takes the short form. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-74908]: **POS-74908.** A database that records no level for `dataLoss` or `accessWidening` has the level `with-consent` for it. *Applies to:* Every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

| Level | `db update` | `db migrate` |
| --- | --- | --- |
| `forbidden` | Refuses the change, even with `--delete` or `--allow` | Refuses a run that contains such a migration[^POS-79931] |
| `with-consent` | Runs it only with consent, from a prompt or a flag such as `--delete`, also in the migrations of an extension[^POS-10944] | Runs it[^POS-69727] |
| `permitted` | Runs it without a question[^POS-53894] | Runs it[^POS-69727] |

[^POS-79931]: **POS-79931.** Under the level `forbidden`, `db update` must refuse a change that loses data or widens access, even with `--delete` or `--allow`, and `db migrate` must refuse a run that contains a migration that does so. *Applies to:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. The level of the database counts, or with `--permit-policy-change` the one that the ref declares. A migration that copies the data elsewhere before it drops the original is refused, too: only `--rename`, or `--convert` in `migration plan`, avoids the loss. Raw SQL and a data transform count as a loss only if their recorded class is `destructive`, and never as a change of access. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-10944]: **POS-10944.** Under the level `with-consent`, `db update` must have the user's consent to each operation that loses data or widens access before it runs anything. *Applies to:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-69727]: **POS-69727.** Under the levels `with-consent` and `permitted`, `db migrate` runs a migration that loses data or widens access, without a question. *Applies to:* The settings `dataLoss` and `accessWidening`, also for a loss that somebody wrote into the migration by hand, on every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-53894]: **POS-53894.** Under the level `permitted`, `db update` runs an operation that loses data or widens access without a question. *Applies to:* The settings `dataLoss` and `accessWidening`, on every target. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

In the database and in a ref file, a level has a prefix, such as `data-loss-forbidden` or `access-widening-with-consent`.[^POS-30974]

**Under `forbidden`, it doesn't help to copy the data first.** A migration that copies the data elsewhere and then drops the original is refused, too.[^POS-79931] Only a *[statement](../../glossary.md#statement-migration)* by which nothing is lost changes the outcome: `--rename`, or `--convert` for `migration plan`.

**`db migrate` never asks,**[^POS-69727] because the operations of a migration are in the repository, where they can be reviewed before the run. `migration plan` also asks about each loss before it writes a migration.[^POS-70927] Two kinds of loss get past this question. Nobody has consented to a loss that somebody wrote into a migration by hand, and only `forbidden` stops it. And Prisma doesn't read what raw SQL and a data transform do, so a loss in them can pass even under `forbidden`: they count as a loss only if their recorded class is `destructive`, and never as a change of access.[^POS-79931]

[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Applies to:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. It doesn't ask about a change of access, because the migration can be reviewed before it runs. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

`db init` isn't checked against the data protection policy, because it only adds to the schema.[^POS-62694]

[^POS-62694]: **POS-62694.** `db init` isn't checked against the data protection policy, because it only adds to the schema. *Applies to:* Every target. If the creation of a row-level security policy ever counts as a change of access, `db init` must be checked, too. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**A command checks the policies before it runs an operation on the user's schema.**[^POS-35999] Only Prisma's own tables may have been brought up to date by then.

[^POS-35999]: **POS-35999.** A command must check the policies of the database before it runs the first operation on the user's schema. *Applies to:* Every command that changes a database, on every target. Prisma's own tables may have been brought up to date before the check. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

### `db sign --force`

Sometimes a database has to be signed again although its schema stays as it is. The usual case is a project that changes the list of capabilities which its contract requires. The signature of each SQL database has a hash of this list, so each has to be signed again, but none needs a migration. (A MongoDB contract lists no capabilities.)[^POS-34207] `db migrate` signs the application's contract space again only if it runs a migration of the application. If none is pending, `db sign` has to do it, and a database that permits only migrations refuses that.

[^POS-34207]: **POS-34207.** After the list of capabilities that a contract requires has changed, each database that was signed for the old list must be signed again, and needs no migration for this. *Applies to:* Every SQL database. `db migrate` signs the application's contract space again only if it runs a migration of the application. Otherwise `db sign` does it, or `db update` where the change policy permits `reconcile`.

**`db sign --force` signs such a database, and is the one exception to the change policy.** It still checks that the schema satisfies the contract, and changes neither the schema nor the policies.[^POS-74780] The other use is an upgrade of Prisma ORM after which databases have to be signed again, for example because it changes how hashes are computed ([ADR 332](../../../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)).

[^POS-74780]: **POS-74780.** `db sign --force` signs a database whose change policy permits only migrations, and must override nothing else: it still checks that the database matches the contract, and changes no schema and no policy. *Applies to:* Every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**Add `--no-advance-ref` for every database that isn't the development database.** Otherwise, `db sign` also moves the `db` ref to the contract of the database that it signs, and the next `migration plan` starts there ([Refs](refs.md#db-sign)).[^POS-94614]

[^POS-94614]: **POS-94614.** The `db` ref must follow the development database only, and must never be moved to the contract of another database. *Applies to:* What documents, skills and advice tell users to do. No command enforces it: `db sign` moves `db` also if another database is named with `--db`, so for every other database it is run with `--no-advance-ref`, or with `--advance-ref` and the name of another ref. *Why:* [Refs](refs.md#db-sign)

**Only two texts tell somebody to use `--force`:** the published skill `prisma-8`, for the changed list, and the instructions for such an upgrade. The skill says to ask the user before running it on production. No error, next action or output offers it, unless it repeats a command to which the user gave the flag.[^POS-22194] Signing can take a database off its migration graph, so it has to stay a deliberate act.

[^POS-22194]: **POS-22194.** No error, next action or command output may offer `db sign --force`, unless the user gave the flag in the command that is repeated. *Applies to:* Every error and output. Two instructions name it, for a database that permits only migrations: those for an upgrade after which databases have to be signed again, and those in the skill for signing again after the list of required capabilities has changed.

## How the policies change

**A ref declares the policies that its database should have.** [Refs](refs.md) says how a person edits them. A command that gets this ref compares them with the policies that the database records. If they differ, it refuses with `MIGRATION.POLICY_MISMATCH` before it runs anything.[^POS-63024] A setting that the ref doesn't declare isn't compared, and the database keeps it. `migration status` only reports the difference.

[^POS-63024]: **POS-63024.** A command that gets a ref must refuse, before it runs anything, if a policy setting that the ref declares differs from the one that the database has. *Applies to:* `db migrate --to <ref>`, `db update --to <ref>`, their dry runs and a Composer deploy with a ref, unless `--permit-policy-change` is given. `migration status --to <ref>` only reports it. A setting that the ref doesn't declare isn't compared. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**Only a run with `--permit-policy-change` writes the ref's policies into the database,** and only once its other changes have succeeded.[^POS-96283] A deploy that wrote them without this flag would override the very policy that it has to obey. With the flag, the run is checked against the policies that the ref declares, and not against the old ones. If there is nothing else to change, it runs no operation, and writes the policies.[^POS-83068] On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay.

[^POS-96283]: **POS-96283.** Only a run with `--permit-policy-change` may write the policies that a ref declares into the database, and only after its other changes have succeeded. *Applies to:* `db migrate`, `db update` and the control API, on every target. On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-83068]: **POS-83068.** If a run with `--permit-policy-change` has no migration or other change of the schema to make, it must run no operation, and write the policies. *Applies to:* `db migrate`, `db update` and the control API, on every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**No command only changes the policies of a database,** such as `db policy set`.[^POS-66362] A pipeline can only deploy, and a second way to change a policy would be a second way around the review.

[^POS-66362]: **POS-66362.** Prisma 8 must not have a command of its own, such as `db policy set`, that changes the policies of a database without a deploy or `db update` to a ref. *Applies to:* Every target. `migration ref policy` changes only the file of a ref. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**No error, output or skill suggests changing a policy, not even to tighten it, or asking its owner to do so.**[^POS-98072] An agent that was just refused does whatever the error offers, and would so remove the protection that stopped it. So a refusal says what was refused, and how to correct the refused work. A mismatch states the difference, and says to report it to whoever owns the database. To name `--permit-policy-change` or `migration ref policy`, or to describe what they do, counts as a suggestion, too. There are four exceptions:

[^POS-98072]: **POS-98072.** No error, next action, command output or skill may suggest changing a policy of a database or a ref, not even to tighten it, and not to its owner either. *Applies to:* Everything that Prisma 8 tells a user or agent. Naming `migration ref policy` or `--permit-policy-change`, or describing what they do, counts as suggesting it, with four exceptions. Help and reference documentation, such as the README of the command line and the reference in the skill `prisma-8`, may describe both as facts, but not as an answer to a refusal. The skill may say that they are no way past a refusal, and may use the flag on an empty scratch database that is created to rehearse a deploy. And advice repeats the flag in a command to which the user gave it. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

- **Help and reference documentation describe the flag and the commands as facts,** but never as an answer to a refusal.[^POS-98072] Reference documentation includes the README of the command line, these design documents, and the reference in the published skill, `prisma-8`, which our users' agents load. The skill has to describe both.[^POS-42899] An agent that finds them there should leave them, because they are no advice.
- **The skill may name them to say that they are no way past a refusal.**[^POS-98072]
- **The skill may use the flag on an empty scratch database,** which somebody creates to rehearse a deploy.[^POS-98072] There, it protects nothing.
- **Advice that repeats a command to which the user gave the flag repeats the flag,** and never adds it.[^POS-56954]

[^POS-42899]: **POS-42899.** The published skill must describe the `migration ref policy` commands and the flag `--permit-policy-change`. *Applies to:* The skill `prisma-8`, as reference beside the format of a ref file, and never as an answer to a refusal. That no error may suggest them is no reason to remove them from the skill. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-56954]: **POS-56954.** Advice may print a command with `--permit-policy-change` only if the user gave this flag. *Applies to:* Every error, warning and next action. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

The help of `migration ref policy set` and `delete` says that a refused deploy or plan is no reason to change the policies.[^POS-75188] And nothing that the `migration ref policy` commands print, not even their help, names `--permit-policy-change`.[^POS-50910]

[^POS-75188]: **POS-75188.** The help of `migration ref policy set` and `migration ref policy delete` must say that a refused deploy or plan is no reason to change the policies of a ref. *Applies to:* These two commands.
[^POS-50910]: **POS-50910.** Nothing that the `migration ref policy` commands print, including their help, may name `--permit-policy-change`. *Applies to:* `show`, `set` and `delete`, and the help of the group.

A test over all policy errors checks what they advise. [Another one](../../../../packages/1-framework/3-tooling/cli/test/orm/ref-policy-advice.test.ts) checks which source files name `ref policy`, and what these commands print. What the files that may name it and the skill advise, a reviewer has to check.

## What a dry run shows

A pull request adds two migrations, and CI asks what the deploy will do:

```bash
prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_ONLY_URL"
```

**`db migrate --dry-run` takes the same inputs as `db migrate`, and no others:** `--db`, `--to`, `--permit-policy-change`, `--advance-ref` and `--no-advance-ref`, besides `--config` and options for the output.[^POS-34633] Like the run, it starts at the contract that the signature names, and takes into account which *[data invariants](../../glossary.md#invariant)* the signature records. It refuses with the same code whatever the run would refuse before its first operation.[^POS-79473] There are two exceptions, [below](#what-a-dry-run-that-passes-doesnt-promise).

[^POS-34633]: **POS-34633.** `db migrate --dry-run` must take exactly the inputs that `db migrate` takes, and no others. *Applies to:* Every option except `--config` and options for the output, such as `--json`.
[^POS-79473]: **POS-79473.** `db migrate --dry-run` must refuse, with the same error code, whatever `db migrate` would refuse before it runs its first operation. *Applies to:* Every target, with two exceptions. It doesn't check whether the server has the capabilities that the contract requires. And on a database whose Prisma tables are still where a release candidate kept them, it refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, although the run would succeed.

**It writes nothing, takes no lock, and reads only Prisma's own tables.** So a role that may read these tables and nothing else is enough for CI.[^POS-35483]

[^POS-35483]: **POS-35483.** `db migrate --dry-run` must write nothing, take none of the locks that the run takes, and read only Prisma's own tables, so that a role that may read nothing else can run it. *Applies to:* Every target. *Why:* [ADR 364](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)

**`db migrate --dry-run` and `migration status` always read the database, and have no `--from`.**[^POS-66222] `db migrate` always starts where the database is, so a preview from another contract would show a run that can never happen. Without a database, both refuse with `CONFIG.DB_CONNECTION_REQUIRED`. With `--from`, both fail with `CLI.COMMAND_MOVED`, which names the command to run instead. To see the migrations without a database, use `migration graph`. `migration plan` and `migration new` do have a `--from`, because there it says where a new migration starts, and this concerns only files.

[^POS-66222]: **POS-66222.** `db migrate --dry-run` and `migration status` must read the database that they report on and start where it is, so they have no `--from` and there is no preview of a deploy without the database. *Applies to:* Every contract space, also in CI and for pull requests. `migration graph` shows the migrations without a database, and `migration plan` and `migration new` have a `--from`, because it says where a new migration starts. *Why:* [Declined features](../declined-features.md), [Declined features: Declined features](../declined-features.md#declined-features)

### Why there is no preview without the database

Suppose that production has run two migrations with the data invariants `backfill-prices` and `normalize-emails`, and that the `production` ref requires both. A branch adds a migration with a third. A preview without the database could only take the contract that the ref on the main branch names, and assume a database that is at this contract and has no data invariants. So it would require the first two again, find no migration on the way that provides them, and refuse a merge whose deploy would succeed. Only the database knows which contract and which data invariants its signature records.

These ways around it were turned down:

- **Assume that the database has the data invariants which the ref requires.** This would correct the example. But a ref says what a database should have, and not [what it has](refs.md#what-a-ref-says).
- **Read the database, but start from the contract that `--from` names.** This combines the data invariants of the real database with a contract that it isn't at, and so shows a run that can never happen, either.
- **An offline check for pull requests, from the ref on the main branch to the one on the branch.** It was wanted for CI that can't reach production. It assumes the same as the first one, and is wrong for the same reason.
- **A preview for a new database,** with `migration status --from @empty`. It describes no database that exists. Which paths there are is a question about the graph, and `migration graph` answers it.

A pull request check without access to production therefore has no preview.[^POS-66222] The deploy is the check: before it applies a migration, it refuses whatever the dry run would refuse, except in the case of [a release candidate's database](#what-a-dry-run-that-passes-doesnt-promise). But this happens after the merge. The decision should be looked at again if there is ever a way to know, without the database, what its signature records.

A check with access holds a credential for production, and the code of the pull request runs in the same job and can use it. So run it only where this code is trusted, and not for pull requests from forks.

### What a dry run that passes doesn't promise

**The deploy can still fail after a dry run that passed,** and nothing may promise otherwise.[^POS-81650] The run finds some failures only while it runs:

[^POS-81650]: **POS-81650.** Nothing may present a `db migrate --dry-run` that passes as a promise that the deploy succeeds. *Applies to:* Documentation, skills and command output. An operation's check, an error of the database or a change by another command can still stop the deploy.

- a check before or after an operation finds data that the operation doesn't expect,
- the database returns an error,
- another command changes the database between the preview and the deploy.

**The dry run doesn't check whether the server has the capabilities that the contract requires.**[^POS-79473] The run does, before its first operation, and refuses with `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`. This check is part of each target's runner, and to make it without a run would take a new interface on every target.

**On a database of a release candidate, the dry run refuses although the run would succeed.**[^POS-79473] Release candidates kept Prisma's own tables in another place. The run moves them before it plans. The dry run may write nothing, so it can't, and refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`. The first command that changes the database moves the tables, and then previews work again.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

<!-- recall:end -->
