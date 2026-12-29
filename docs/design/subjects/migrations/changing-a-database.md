---
type: Subject Page
title: "Changing a database"
description: "The two ways to change a database: running its migrations, or bringing it to a contract directly with `db update`. Also the policies in which a database records which way it allows and whether it may lose data, and what a dry run shows and does not promise. For example: `db update` refuses a database that allows only migrations. Which contract an environment should have belongs to \"Refs\", and how one migration is applied to \"Migrations\"."
x-presents: [POS-19603, POS-86008]
---

# Changing a database

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

Prisma 8 has two ways to bring a database to another contract. The database itself records which of them it allows, and whether a change may lose data.[^POS-19603][^POS-51379]

[^POS-19603]: **POS-19603.** Prisma 8 changes a database to another contract in one of two ways only: `migrate` runs the migrations of the migration graph, and `reconcile` compares the live database with a contract and runs the difference. *Applies to:* The application's contract space, for every command, control API and deploy, on every target. The contract space of an extension is always changed by the extension's migrations. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-51379]: **POS-51379.** Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository. *Applies to:* Every target. A ref only declares which policies its database should have. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

## The two ways

| Way | What happens | Commands |
| --- | --- | --- |
| `migrate` | Runs the migrations in the repository that lead from the database's present contract to the target | `db migrate`, and a deploy with Prisma Composer, our deployment tool |
| `reconcile` | Compares the live database with a contract, runs the operations that are missing, and signs the database, which records the contract that it has now | `db update`, and `db init`, which only adds to the schema, and fails if the contract needs more.[^POS-38172] `db sign` does only the last step |

[^POS-38172]: **POS-38172.** `db init` must run only operations that add to the schema, and fail if the contract needs any other. *Applies to:* Every run of `db init`, on every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**A database whose migration history has to be kept, such as production, changes only by migrations.**[^POS-83738] `db update` is for every other database: a local, development, staging or preview database, shared or not.[^POS-76903]

[^POS-83738]: **POS-83738.** A database whose migration history has to be kept must change only by migrations, and never by `db update`. *Applies to:* Production and every other database whose migration history has to be kept, on every target. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-76903]: **POS-76903.** `db update` is for every database whose migration history doesn't have to be kept, and not only for local or development databases. *Applies to:* Local, development, staging and preview databases, shared or not, on every target. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)

**No command pushes a contract to production without a migration.**[^POS-83325] Users of Prisma 7 know this as `db push`. In Prisma 8, plan a migration with `migration plan`, review it, and run `db migrate`. So the team sees in the repository what will happen, before it happens.

[^POS-83325]: **POS-83325.** Prisma 8 must not have a command or option that pushes a contract to production without a migration, as `db push` in Prisma 7 can. *Applies to:* Every command and option of Prisma 8. `db update` on a database whose migration history doesn't have to be kept is no such command. *Why:* [Declined features](../declined-features.md), [Declined features: Declined features](../declined-features.md#declined-features)

**`db update` neither reads the migration graph nor writes a migration.**[^POS-40320] It plans from what the database really contains, whatever contract its signature names.[^POS-69522] So it also repairs a database that somebody changed by hand. If the snapshot store has the contract that the signature names, `db update` uses it to recognize renamed things and to name what would be lost.

[^POS-40320]: **POS-40320.** `db update` must plan its changes from the live database, and neither walk the migration graph nor write a migration. *Applies to:* The application's contract space, on every target. The rule doesn't hold for the contract space of an extension, which `db update` changes by the extension's migrations.
[^POS-69522]: **POS-69522.** `db update` must not refuse a database because of the contract that its signature names, also if that contract is not in the migration graph. *Applies to:* The application's signature in every database whose change policy permits `reconcile`, on every target. An extension's signature has to be in the graph of the extension. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)

**All this is about the [contract space](../migrations.md#the-model) of the application.** `db init` and `db update` run the migrations of an extension, too, also if the database permits only `reconcile`.[^POS-25785] An extension's signature therefore has to be in the graph of the extension.

[^POS-25785]: **POS-25785.** The contract space of an extension must be changed only by the migrations that the extension brings, up to its newest contract, whichever command changes the database. *Applies to:* `db migrate`, `db init` and `db update`. The last two do so also if the change policy permits only `reconcile`, under which `db migrate` is refused. An extension that ships no migrations, because Prisma changes nothing that it declares, is only signed. *Why:* [Migrations](../migrations.md#the-model)

## Which changes a database allows

A database records two policies, so that a command knows them without the repository ([ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)).[^POS-51379]

**The *change policy* says which of the two ways may change the database:** `migrate`, `reconcile` or both. A command that needs a way that isn't allowed refuses.[^POS-86008] If the database records nothing, both are allowed.[^POS-86363]

[^POS-86008]: **POS-86008.** A command must refuse to change a database if the change policy doesn't permit the way that the command uses. *Applies to:* `db migrate` and a Composer deploy need `migrate`. `db init`, `db update`, their dry runs and `db sign` need `reconcile`. The policy of the database counts, or with `--permit-policy-change` the one that the ref declares. The only exception is `db sign --force`. *Why:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-86363]: **POS-86363.** A database that records no change policy permits both `migrate` and `reconcile`. *Applies to:* Every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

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

**A detour doesn't help under `forbidden`.** A migration that copies the data elsewhere and then drops the original is refused, too.[^POS-79931] Only a *[statement](../../glossary.md#statement-migration)* by which nothing is lost changes the outcome: `--rename`, or `--convert` for `migration plan`. Raw SQL and data transforms aren't covered, because their content isn't read (see below).

`db init` isn't checked against this policy, because it only adds.[^POS-62694]

[^POS-62694]: **POS-62694.** `db init` isn't checked against the data protection policy, because it only adds to the schema. *Applies to:* Every target. If the creation of a row-level security policy ever counts as a change of access, `db init` must be checked, too. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

`db migrate` asks nothing, because `migration plan` has asked about each loss before it wrote the migration.[^POS-70927] A loss that somebody wrote into a migration by hand was never agreed to, and only `forbidden` stops it. What raw SQL and a data transform do isn't read, so a loss in them can pass even under `forbidden`. They count as a loss only if their recorded class is `destructive`, and never as a change of access.[^POS-79931][^POS-69727]

[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Applies to:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. It doesn't ask about a change of access, because the migration is reviewed before it runs. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**The policy that the database records decides, and not the name of the environment or its URL.**[^POS-96780] So the same command behaves the same in development and in production, unless their policies differ.

[^POS-96780]: **POS-96780.** The policies that a database records must decide how commands may change it, and not the name of the environment or the connection URL. *Applies to:* Every command that changes a database, in development, staging and production.

**A command checks both policies before it runs an operation on the user's schema.**[^POS-35999] Only Prisma's own tables may have been brought up to date by then.

[^POS-35999]: **POS-35999.** A command must check the policies of the database before it runs the first operation on the user's schema. *Applies to:* Every command that changes a database, on every target. Prisma's own tables may have been brought up to date before the check. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

### `db sign --force`

A project changes the list of capabilities that its contract requires. This needs no migration, but the signature of each SQL database has a hash of the list, so each has to be signed again. (A MongoDB contract lists no capabilities.)[^POS-34207] `db migrate` signs a database only if it applies a migration. If none is pending, `db sign` has to do it, and a database that allows only migrations refuses that.

[^POS-34207]: **POS-34207.** After the list of capabilities that a contract requires has changed, each database that was signed for the old list must be signed again, and needs no migration for this. *Applies to:* Every SQL database. `db migrate` signs a database only if it applies a migration. Otherwise `db sign` does it, or `db update` where the change policy permits `reconcile`.

**For this, `db sign --force` signs such a database, as the one exception to the change policy.** It still checks that the database matches the contract, and changes neither the schema nor the policies.[^POS-74780] The other use is an upgrade of Prisma ORM after which databases have to be signed again, for example because it changes how hashes are computed ([ADR 332](../../../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)).

[^POS-74780]: **POS-74780.** `db sign --force` signs a database whose change policy permits only migrations, and must override nothing else: it still checks that the database matches the contract, and changes no schema and no policy. *Applies to:* Every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**Only two texts tell somebody to use the flag:** the published skill `prisma-8`, for the changed list, and the instructions for such an upgrade. The skill says to ask the user before running it on production. No error, next action or output offers it, unless it repeats a command to which the user gave the flag.[^POS-22194] Signing can take a database off its migration graph ([ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)), so it has to stay a deliberate act.

[^POS-22194]: **POS-22194.** No error, next action or command output may offer `db sign --force`, unless the user gave the flag in the command that is repeated. *Applies to:* Every error and output. Two instructions name it, for a database that permits only migrations: those for an upgrade after which databases have to be signed again, and those in the skill for signing again after the list of required capabilities has changed.

## How the policies change

**A ref declares the policies that its database should have.** [Refs](refs.md) says how a person edits them. If they differ from those that the database records, a command that gets this ref refuses with `MIGRATION.POLICY_MISMATCH` before it runs anything.[^POS-63024] Settings that the ref doesn't declare aren't compared, and the database keeps them. `migration status` only reports the difference.

[^POS-63024]: **POS-63024.** A command that gets a ref must refuse, before it runs anything, if a policy setting that the ref declares differs from the one that the database has. *Applies to:* `db migrate --to <ref>`, `db update --to <ref>`, their dry runs and a Composer deploy with a ref, unless `--permit-policy-change` is given. `migration status --to <ref>` only reports it. A setting that the ref doesn't declare isn't compared. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**Only a run with `--permit-policy-change` writes the ref's policies into the database,** and only once its other changes have succeeded.[^POS-96283] The run is checked against the policies that the ref declares, and not against the old ones. If there is nothing else to change, it runs no operation, and writes the policies.[^POS-83068] On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay. A deploy that wrote them without this flag would override the very policy that it has to obey. There is no separate command for this, such as `db policy set`,[^POS-66362] because a pipeline can only deploy, and a second way to change a policy would be a second way around the review.

[^POS-96283]: **POS-96283.** Only a run with `--permit-policy-change` may write the policies that a ref declares into the database, and only after its other changes have succeeded. *Applies to:* `db migrate`, `db update` and the control API, on every target. On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-83068]: **POS-83068.** If a run with `--permit-policy-change` has no migration or other change of the schema to make, it must run no operation, and write the policies. *Applies to:* `db migrate`, `db update` and the control API, on every target. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-66362]: **POS-66362.** Prisma 8 must not have a command of its own, such as `db policy set`, that changes the policies of a database without a deploy or `db update` to a ref. *Applies to:* Every target. `migration ref policy` changes only the file of a ref. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**No error, output or skill suggests changing a policy, not even to tighten it, or asking its owner to do so.**[^POS-98072] This holds for the policies of databases and of refs, and for naming `--permit-policy-change`, `migration ref policy` or what they do. If the user gave the flag, advice that repeats their command repeats it, and never adds it.[^POS-56954] A refusal says what was refused, and how to correct the refused work. A mismatch states the difference, and says to report it to whoever owns the database. An agent that was just refused does whatever the error offers, and would so remove the protection that stopped it. Documentation, help and the published skill, `prisma-8`, which our users' agents load, may describe the flag and the commands as facts, but never as an answer to a refusal. And the skill has to:[^POS-42899] its reference on ref files describes them, which is no advice. The help of `migration ref policy set` and `delete` says that a refused deploy or plan is no reason to change the policies.[^POS-75188]

[^POS-98072]: **POS-98072.** No error, next action, command output or skill may suggest changing a policy of a database or a ref, not even to tighten it, and not to its owner either. *Applies to:* Everything that Prisma 8 tells a user or agent. Naming `migration ref policy` or `--permit-policy-change`, or describing what they do, counts as suggesting it, except where advice repeats a command to which the user gave the flag. Help and reference documentation may describe both as facts, but not as an answer to a refusal. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-56954]: **POS-56954.** Advice may print a command with `--permit-policy-change` only if the user gave this flag. *Applies to:* Every error, warning and next action. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-42899]: **POS-42899.** The published skill must describe the `migration ref policy` commands, although no error may name them. *Applies to:* The skill `prisma-8`, as reference beside the format of a ref file, and never as an answer to a refusal.
[^POS-75188]: **POS-75188.** The help of `migration ref policy set` and `migration ref policy delete` must say that a refused deploy or plan is no reason to change the policies of a ref. *Applies to:* These two commands.

A test over all policy errors checks this. [Another one](../../../../packages/1-framework/3-tooling/cli/test/orm/ref-policy-advice.test.ts) searches our source files for `ref policy`, and lists those that may name it. What these files and the skill advise, a reviewer has to check.

## What a dry run shows

A pull request adds two migrations, and CI asks what the deploy will do:

```bash
prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_ONLY_URL"
```

**`db migrate --dry-run` takes the same inputs as `db migrate`, and no others:** `--db`, `--to`, `--permit-policy-change`, `--advance-ref` and `--no-advance-ref`, besides `--config` and options for the output.[^POS-34633] It starts where the database is, takes into account which *[data invariants](../../glossary.md#invariant)* the database has, and refuses with the same code whatever the run would refuse before its first operation.[^POS-79473] There are two exceptions, below.

[^POS-34633]: **POS-34633.** `db migrate --dry-run` must take exactly the inputs that `db migrate` takes, and no others. *Applies to:* Every option except `--config` and options for the output, such as `--json`.
[^POS-79473]: **POS-79473.** `db migrate --dry-run` must refuse, with the same error code, whatever `db migrate` would refuse before it runs its first operation. *Applies to:* Every target, with two exceptions. It doesn't check whether the server has the capabilities that the contract requires. And on a database whose Prisma tables are still where a release candidate kept them, it refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, although the run would succeed.

**It writes nothing, takes no lock, and reads only Prisma's own tables.** So a role that may read these tables and nothing else is enough for CI.[^POS-35483]

[^POS-35483]: **POS-35483.** `db migrate --dry-run` must write nothing, take none of the locks that the run takes, and read only Prisma's own tables, so that a role that may read nothing else can run it. *Applies to:* Every target. *Why:* [ADR 364](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)

**`db migrate --dry-run` and `migration status` always read the database, and have no `--from`.**[^POS-66222] `db migrate` has none either, because it always starts where the database is. Without a database, both refuse with `CONFIG.DB_CONNECTION_REQUIRED`. With `--from`, both fail with `CLI.COMMAND_MOVED`, which names the command to run instead. `migration graph` shows the migrations without a database. `migration plan` and `migration new` keep their `--from`, because there it says where a new migration starts, which is about files.

[^POS-66222]: **POS-66222.** `db migrate --dry-run` and `migration status` must read the database that they report on and start where it is, so they have no `--from` and there is no preview of a deploy without the database. *Applies to:* Every contract space, also in CI and for pull requests. `migration graph` shows the migrations without a database, and `migration plan` and `migration new` have a `--from`, because it says where a new migration starts. *Why:* [Declined features](../declined-features.md#declined-features)

### Why there is no preview without the database

Production has the data invariants `backfill-prices` and `normalize-emails`, because it has run the migrations that provide them, and the `production` ref requires both. A branch adds a third. A preview from the contract that the ref on the main branch names has to invent a database at this contract, and the invented one has none. So it requires the first two again, finds no migration on the way that provides them, and refuses a merge whose deploy would succeed. Only the database knows which contract and which data invariants it has.

These ways around it were turned down:

- **Assume that the database has the data invariants which the ref requires.** This would correct the example. But [no ref shows what a database has now](refs.md#what-a-ref-says).[^POS-94156]
- **Read the database, but start from the contract that `--from` names.** This previews a run that can't happen, because it combines the data invariants of the real database with a contract that it doesn't have.
- **An offline check for pull requests, from the ref on the main branch to the one on the branch.** It was wanted for CI that can't reach production. It assumes the same as the first one, and is wrong for the same reason.
- **A preview for a new database,** with `migration status --from @empty`. No such database exists. Which routes there are is a question about the graph, and `migration graph` answers it.

[^POS-94156]: **POS-94156.** No command may take a ref as evidence of what a database has now, because only the database's signature and config say that. *Applies to:* Every ref, also `db` and one that a command has moved. `migration plan` and `migration new` start at the `db` ref without a connection, because they only write files, and `db migrate` then compares with the signature. *Why:* [Refs](refs.md#what-a-ref-says)

A pull request check without access to production therefore has no preview.[^POS-66222] The deploy is the check: it refuses, before it applies a migration, whatever the dry run would refuse, except in the case of [a release candidate's database](#what-a-dry-run-that-passes-doesnt-promise). But this happens after the merge. Look at this again if a way appears to know without the database which contract and which data invariants it has.

A check with access holds a credential for production. Run it only where the code of the pull request is trusted, and not for forks, because code in the pull request runs in the same job and can use the credential.

### What a dry run that passes doesn't promise

**The deploy can still fail after a dry run that passed,** and nothing may promise otherwise.[^POS-81650] The run finds some failures only while it runs:

[^POS-81650]: **POS-81650.** Nothing may present a `db migrate --dry-run` that passes as a promise that the deploy succeeds. *Applies to:* Documentation, skills and command output. An operation's check, an error of the database or a change by another command can still stop the deploy.

- a check before or after an operation finds data that the operation doesn't expect,
- the database returns an error,
- another command changes the database between the preview and the deploy.

**The dry run doesn't check whether the server has the capabilities that the contract requires.**[^POS-79473] The run does, before its first operation, and refuses with `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`. This check is part of the runner of each target, and to make it without a run would take a new interface on each of them.

**On a database of a release candidate, the dry run refuses although the run would succeed.**[^POS-79473] Release candidates kept Prisma's own tables in another place. The run moves them first, and the dry run writes nothing, so it refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`. The first command that changes the database moves them, and then previews work again.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

<!-- recall:end -->
