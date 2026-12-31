---
type: Subject Page
title: "Refs"
description: "How a ref, a small file in the repository, says what the next deploy will do to an environment's database, who may change what it requires, and how the `db` ref records where the development database is. For example: no error advises removing a data invariant from a ref to make a deploy pass. What the policies in a ref mean belongs to \"The change policy and the data protection policy\"."
x-belongs-to: /design/subjects/migrations.md
x-presents: [TRM-381352, POS-24573, POS-63256, POS-13214, POS-39032]
---

# Refs

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

A *ref* is a small file in the repository that gives a contract a name.[^TRM-381352] The ref of an environment, such as `production`, decides to which contract the next deploy brings the database of this environment.[^POS-93170] It is the file `migrations/app/refs/production.json`, and in a pull request[^POS-981863] it changes like this:

[^TRM-381352]: **TRM-381352.** **Ref** A ref is a named pointer to a contract, which is stored in a file of the repository. *Explained in:* [Glossary](../../glossary.md#ref-contract-ref), [Migrations](../migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration), [The commands for migrations](commands.md#you-name-a-contract-by-hash-ref-or-migration)
[^POS-93170]: **POS-93170.** A ref should be named after the environment whose database a deploy migrates to its contract. *Scope:* Every ref that users create. No command enforces it. The names `db`, for the development database, and `head`, which the tools keep, are exceptions. *Explained in:* [Glossary](../../glossary.md#ref-contract-ref)
[^POS-981863]: **POS-981863.** A team should change the ref of an environment in a pull request, so that the review also covers what the next deploy will do to the database. *Scope:* Every ref that names the contract for a deploy, such as `production`. The ref `db` is another matter, because commands keep it up to date. No command enforces it. *Explained in:* [Migrations](../migrations.md#db-migrate-runs-the-migrations-that-a-database-still-needs)

```diff
 {
   "formatVersion": 1,
-  "hash": "7b20…",
+  "hash": "c41e…",
   "invariants": []
 }
```

After this change, the next deploy runs the migrations that lead from the contract in the database's [signature](../../glossary.md#contract-signature)[^POS-84180] to the new one.[^POS-20340] A pull request can also add an id to `invariants`. Then the deploy makes sure that the data change with this id has run.[^POS-30677] If it adds or changes a policy, the deploy refuses until somebody permits the change.[^POS-63024]

[^POS-84180]: **POS-84180.** Commands must find out from the contract signature where a database is, and never from the ledger, which is a log of how it got there. *Scope:* Finding a path and running migrations, on every target. The ledger may explain an error, and show in `migration status` and `migration log` which migrations ran. The exception is the Prisma contract space, where a release may read the ledger if it meets a database that a later release has already changed. *Explained in:* [Glossary](../../glossary.md#ledger), [Migrations](../migrations.md#the-signature-says-which-contract-a-database-was-checked-against), [The commands for migrations](commands.md#you-name-a-contract-by-hash-ref-or-migration), [The files of a migration](migration-files.md#you-can-correct-a-migration-until-it-is-deployed), [Checking a migration before the deploy](previewing.md#there-is-no-dry-run-without-the-database), [Running a migration: Running a migration](running.md#running-a-migration), [Running a migration: The ledger never decides which migrations run](running.md#the-ledger-never-decides-which-migrations-run), [Verifying and signing a database: Verifying and signing a database](verifying.md#verifying-and-signing-a-database), [Verifying and signing a database: `db sign` signs a database only if it satisfies the contract](verifying.md#db-sign-signs-a-database-only-if-it-satisfies-the-contract)
[^POS-20340]: **POS-20340.** `db migrate` must take the shortest path from the contract in the signature to the target. *Scope:* Every contract space, on every target. If the target requires data invariants, it is the shortest path that provides them (POS-30677). *Explained in:* [Migrations](../migrations.md#db-migrate-runs-the-migrations-that-a-database-still-needs), [Changing a database](changing-a-database.md#you-can-bring-a-database-back-into-the-migration-graph-without-a-reset), [The commands for migrations](commands.md#db-migrate-is-the-same-in-development-and-production), [Running a migration](running.md#db-migrate-takes-the-shortest-path-to-the-target-contract)
[^POS-30677]: **POS-30677.** `db migrate` must take a path whose migrations provide every data invariant that the target requires and the signature does not record yet. *Scope:* Every contract space, on every target. If there is no such path, the command refuses. *Explained in:* [Glossary](../../glossary.md#invariant), [Migrations: `db migrate` runs the migrations that a database still needs](../migrations.md#db-migrate-runs-the-migrations-that-a-database-still-needs), [Migrations: The signature can also record that a migration has changed data](../migrations.md#the-signature-can-also-record-that-a-migration-has-changed-data), [Changing a database](changing-a-database.md#you-can-bring-a-database-back-into-the-migration-graph-without-a-reset), [The commands for migrations](commands.md#you-name-a-contract-by-hash-ref-or-migration), [Checking a migration before the deploy](previewing.md#there-is-no-dry-run-without-the-database), [Running a migration: `db migrate` takes the shortest path to the target contract](running.md#db-migrate-takes-the-shortest-path-to-the-target-contract), [Running a migration: `db migrate` first checks the files, the migration graph and the database](running.md#db-migrate-first-checks-the-files-the-migration-graph-and-the-database), [Verifying and signing a database](verifying.md#a-signature-from-db-sign-doesnt-say-that-a-migration-has-run)
[^POS-63024]: **POS-63024.** A command that gets a ref must refuse, before it runs anything, if a policy setting that the ref declares differs from the one that the database has. *Scope:* `db migrate --to <ref>`, `db update --to <ref>`, their dry runs and a Composer deploy with a ref, unless `--permit-policy-change` is given. The error is `MIGRATION.POLICY_MISMATCH`. `migration status --to <ref>` only reports it. A setting that the ref doesn't declare isn't compared. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

People decide what the ref of an environment says[^POS-63256], and it says what the database *should* have.[^POS-24573] The ref `db` is different: commands keep it up to date[^POS-90780], and it records the contract with which the project's development database was last signed.[^POS-13214]

[^POS-63256]: **POS-63256.** No command may change the policies or invariants of a ref as a side effect of something else. *Scope:* Every command that writes a ref, such as `db migrate`, `db update` and `db sign`. A promotion with `migration ref set <ref> <other ref>` adds the other ref's invariants.
[^POS-24573]: **POS-24573.** A ref for an environment must say what its database should have: the contract, the data invariants and the policies. *Scope:* Every ref of the application except `db`. `db init`, `db update`, `db migrate` and `db sign`, for example with `--advance-ref production`, write the contract with which they signed the database into the `hash` of a ref, and leave its invariants and policies, which go on saying what the database should have. *Explained in:* [Glossary: Change Policy](../../glossary.md#change-policy), [Glossary: Ref (Contract Ref)](../../glossary.md#ref-contract-ref), [Migrations: `migration plan` compares two contracts and writes the migration](../migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration), [Migrations: The signature can also record that a migration has changed data](../migrations.md#the-signature-can-also-record-that-a-migration-has-changed-data), [The commands for migrations](commands.md#db-update-normally-asks-before-it-deletes-data-and-db-migrate-never-does), [Checking a migration before the deploy](previewing.md#there-is-no-dry-run-without-the-database)
[^POS-90780]: **POS-90780.** `db init`, `db update` and `db migrate` must move the application's `db` ref to the contract with which they have signed the database if the connection comes from `prisma.config.ts`. *Scope:* Successful runs outside CI, without `--db`, `--advance-ref` and `--no-advance-ref`. A run that ends at the empty contract leaves `db` as it is, and if the ref can't be written, the run only warns (POS-34483).
[^POS-13214]: **POS-13214.** The `db` ref records the contract with which the development database was last signed, and `migration plan` and `migration new` must start from it unless `--from` names another start, or `migration plan` gets one from `--advance-ref`. *Scope:* Every project that has a `db` ref. On an empty migration graph, `migration new` refuses to start there. *Explained in:* [Glossary](../../glossary.md#ref-contract-ref), [The commands for migrations: You name a contract by hash, ref or migration](commands.md#you-name-a-contract-by-hash-ref-or-migration), [The commands for migrations: No command changes both the repository and a database](commands.md#no-command-changes-both-the-repository-and-a-database)

The examples come from [Migrations](../migrations.md), where a team makes the country of its users required. A is the contract with the optional country, and B the one with the required country. C adds a colleague's `Post` model to A, and D has both changes.

## A ref such as `production` names the contract for the next deploy

A deploy runs `prisma db migrate --to production`, and this brings the database to the contract that the ref `production` names, a small file in the repository. So a team names its refs after its environments[^POS-93170], keeps them with the migrations, and changes them in pull requests. A changed ref is a promise about the next deploy, and the pull request is where the team makes it: everybody sees what the deploy will do to production, and can still say no.[^POS-981863]

A ref says what a database *should* satisfy, and never what it satisfies now.[^POS-24573] [^ASM-946220] When the pull request for the required country is merged, `production` names B, but the signature of the production database still names A. That is why `db migrate` starts from the signature and not from a ref.[^POS-84180]

[^ASM-946220]: **ASM-946220.** A real database can differ from what the files in the repository say about it. *Explained in:* [Migrations](../migrations.md#db-migrate-checks-the-database-before-and-after-each-operation), [Checking a migration before the deploy](previewing.md#there-is-no-dry-run-without-the-database), [Running a migration](running.md#db-migrate-checks-the-database-before-and-after-each-operation)

`migration ref list` and `migration graph`, compared with the main branch, show a reviewer which migrations lead to the new contract. The hash alone tells them little.[^POS-632514] What will really run depends on the database, and [a dry run](previewing.md) shows it.[^POS-66222]

[^POS-632514]: **POS-632514.** Whoever reviews a changed ref has to look up which migrations lead to the new contract, because the hash alone says little. *Scope:* Every ref of an environment. `migration ref list` and `migration graph`, compared with the main branch, show the migrations. What will really run depends on the database, and a dry run shows it.
[^POS-66222]: **POS-66222.** `db migrate --dry-run` and `migration status` must read the database that they report on and start where it is, so they have no `--from` and there is no preview of a deploy without the database. *Scope:* Every contract space, also in CI and for pull requests. `migration graph` shows the migrations without a database, and `migration plan` and `migration new` have a `--from`, because it says where a new migration starts. *Explained in:* [What a script can rely on](../command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Declined features](../declined-features.md), [Declined features: Declined features](../declined-features.md#declined-features), [Migrations](../migrations.md#prisma-orm-reports-mistakes-early-and-says-what-to-do-next), [Checking a migration before the deploy](previewing.md), [Checking a migration before the deploy: `db migrate --dry-run` lists the migrations that the deploy will run](previewing.md#db-migrate---dry-run-lists-the-migrations-that-the-deploy-will-run), [Checking a migration before the deploy: There is no dry run without the database](previewing.md#there-is-no-dry-run-without-the-database)

## `migration plan --advance-ref production` also points the ref to the new contract

`migration plan --advance-ref production` writes a migration that starts at the contract of `production`, and points the ref to the contract at which this migration ends.[^POS-51225] So the migration and the decision to run it in production are in one pull request.[^POS-981863] The author of the required country runs it like this:

[^POS-51225]: **POS-51225.** With `--advance-ref <ref>`, `migration plan` must start at the contract of the ref, write the migration, and point the ref to the contract at which it ends, as one act. *Scope:* The refs of environments. Without the flag, `migration plan` moves no ref. *Explained in:* [Migrations](../migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration), [Changing a database: After trying things out with `db update`, plan one migration](changing-a-database.md#after-trying-things-out-with-db-update-plan-one-migration), [Changing a database: To undo a migration, plan a new one that leads back](changing-a-database.md#to-undo-a-migration-plan-a-new-one-that-leads-back), [Changing a database: If `migration plan` refuses to start, name its start with `--from`](changing-a-database.md#if-migration-plan-refuses-to-start-name-its-start-with---from), [The commands for migrations](commands.md#you-name-a-contract-by-hash-ref-or-migration)

```bash
prisma migration plan --advance-ref production --name require_country --backfill User.country
```

Here, the plan starts at A and leads to the contract of the present code, B. So it begins where production should be, and not where the author's own database is.[^POS-51225] This is the ordinary way to change the ref of an environment. Without the option, `migration plan` changes none.

A team that has a ref for staging and deploys there first plans with `--advance-ref staging`, and later [promotes the contract to production](#migration-ref-set-production-staging-points-production-to-the-contract-of-staging).[^POS-472519]

[^POS-472519]: **POS-472519.** A team that deploys to staging first should plan with `--advance-ref staging`, and later promote the contract to production with `migration ref set production staging`. *Scope:* Every project that has a ref for each of the two environments.

If two branches have each planned a migration with `--advance-ref production`, the migration from the contract on the main branch to the merged one is still missing.[^POS-114360] Suppose that the colleague has also planned with `--advance-ref production`, from A to C. When the second branch is merged, Git reports a conflict in `production.json`: one side says B, the other C. Neither is right, because the merged code needs D. The colleague takes the hash of the main branch, keeps the ids of both sides, and plans again, from B to D.

[^POS-114360]: **POS-114360.** After two branches that each contain a migration are merged, the team has to plan a migration to their common contract and point the ref of the environment to this contract. *Scope:* Every project, if both migrations start at the same contract. The command is `migration plan --advance-ref <name>`. If both branches have changed the same ref, Git reports a conflict in its file, and neither side is right: the team takes the hash of the main branch, keeps the ids of both sides, and plans again. As long as the ref names an older contract, `db migrate --to <name>` finds nothing to run and doesn't refuse. *Explained in:* [Migrations](../migrations.md#db-migrate-runs-the-migrations-that-a-database-still-needs)

`migration ref set <name> <contract>` changes a ref without planning anything. A team uses it to create a ref, to correct one, or to promote. It has no default for the contract, because writing a ref for production by accident is too dangerous.[^POS-52602]

[^POS-52602]: **POS-52602.** `migration ref set` must not have a default for the contract. *Scope:* Every ref.

## You add the required data changes and policies to a ref yourself

A ref can require two more things of its database: that a certain data change has run there, such as one that turns the names of countries into codes, and that it has certain policies, which say how it may be changed.[^POS-24573] To require one, edit the file of the ref, or use `migration ref invariant` and `migration ref policy`. A ref names a data change by its id, which is called a *[data invariant](../../glossary.md#invariant)*[^TRM-170059]. What an environment requires is for people to decide. So no command changes these fields as a side effect of something else, except that a promotion adds data invariants.[^POS-63256]

[^TRM-170059]: **TRM-170059.** **Data invariant** A data invariant is a change of data, such as a backfill, that a migration performs and declares by name. *Explained in:* [Glossary](../../glossary.md#invariant), [Migrations](../migrations.md#the-signature-can-also-record-that-a-migration-has-changed-data)

The signature of a database lists the data invariants of the changes that have run there[^POS-342409], and `invariants` in a ref lists those that its database must have.[^POS-24573] `policies` says [which changes the database should allow](policies.md). After some months, the ref `production` looks like this:

[^POS-342409]: **POS-342409.** The contract signature must list the data invariants that the migrations run in the database have provided. *Scope:* Every contract space, on every target. The contract lists no data, so it can't show whether a change of data was made. `db migrate` writes the ids after each migration, also after one that changes the schema as well. `db sign` never adds one (POS-89728). *Explained in:* [Migrations](../migrations.md#the-signature-can-also-record-that-a-migration-has-changed-data), [Checking a migration before the deploy](previewing.md#there-is-no-dry-run-without-the-database), [Running a migration](running.md#db-migrate-signs-the-database-only-after-a-migration-has-succeeded)

```json
{
  "formatVersion": 1,
  "hash": "d9f3…",
  "invariants": [
    "country-codes"
  ],
  "policies": { "change": ["migrate"] }
}
```

The id `country-codes` belongs to a migration that turns "Germany" and "DE" into the same code. This migration changes only data, so its contract is D before and after, and the hash can't show that production needs it.[^POS-231339] The policy says that only migrations may change this database.[^POS-86008]

[^POS-231339]: **POS-231339.** The author of a migration that changes only data has to give the change an id and add this id to the ref of each environment that needs it, because `db migrate` otherwise doesn't run the migration there. *Scope:* Every target. Such a migration has the same contract before and after, so the contract in the ref can't show that it is needed. Nothing reports an id that somebody has forgotten, and no command adds it, except that a promotion takes over those of the other ref (POS-63256). *Explained in:* [Migrations](../migrations.md#the-signature-can-also-record-that-a-migration-has-changed-data)
[^POS-86008]: **POS-86008.** A command must refuse to change a database if the change policy doesn't permit the strategy that the command uses. *Scope:* `db migrate` and a Composer deploy need `migrate`. `db init`, `db update` and `db sign` need `reconcile`. A dry run is refused like the run itself. The error is `MIGRATION.CHANGE_POLICY_FORBIDS`. The policy of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. The only exception is `db sign --force` (POS-74780). *Explained in:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

Nothing reports a data invariant that somebody has forgotten to add to a ref.[^POS-231339] `migration plan` can't add it, because the author usually writes the id into `migration.ts` only afterwards.[^POS-63256] If the author had left `country-codes` out, `db migrate` would find D in the signature of production and have nothing to do, and the countries would stay as they are.

**In a review, look for an id that is missing, and for one that has gone.**[^POS-733666] A migration that changes only data needs its id in the ref.[^POS-231339] And an id that has gone from the ref is a decision about the data: a database that never had this data change, such as a restored copy, will from then on pass without it.

[^POS-733666]: **POS-733666.** Whoever reviews a pull request has to look for a data invariant that is missing in a ref, and for one that has gone from it. *Scope:* Every ref of an environment. A migration that changes only data needs its id there. If an id has gone, a database that never had this change of data, such as a restored copy, will pass a deploy without it.

`migration ref invariant` and `migration ref policy` change only the file.[^POS-68309] `migration ref invariant add` refuses an id that no migration provides, because a deploy to a database without it would fail.[^POS-94753] `migration ref policy set` refuses an invalid value, and says for each setting whether the new value tightens or loosens the protection, or leaves it unchanged.[^POS-19487] The database itself doesn't know a new policy until [a deploy has recorded it there](policies.md).[^POS-96283] If a policy is taken out of the ref, it is no longer compared[^POS-63024], and the database keeps it.

[^POS-68309]: **POS-68309.** `migration ref policy` and `migration ref invariant` must change only the file of the ref, and never connect to a database. *Scope:* All of their subcommands.
[^POS-94753]: **POS-94753.** `migration ref invariant add` must refuse an id that no migration on disk provides, and leave the file as it is. *Scope:* Every ref of the application. A migration provides an id once its `migration.ts` has been run. *Explained in:* [Glossary](../../glossary.md#invariant)
[^POS-19487]: **POS-19487.** `migration ref policy set` must refuse an invalid value before it changes the file, and label each setting that it writes as `tightens`, `loosens` or `unchanged`. *Scope:* Every setting. If the ref declared nothing, the new value is compared with the default.
[^POS-96283]: **POS-96283.** Only a run with `--permit-policy-change` may write the policies that a ref declares into the database, and only after its other changes have succeeded. *Scope:* `db migrate`, `db update` and the control API, on every target. On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

`migration ref set` has no options for data invariants and policies. Otherwise, an agent that uses it to recover from a refused deploy would see there how to loosen a policy.[^POS-849343]

[^POS-849343]: **POS-849343.** `migration ref set` must have no options for data invariants and policies, because an agent that uses it to recover from a refused deploy would see there how to loosen a policy. *Scope:* This command. `migration ref invariant` and `migration ref policy` change these fields.

Every command that writes a ref keeps the fields that it isn't meant to change[^POS-64511], and sorts the ids, so that two branches that add the same ids write the same file.[^POS-79730] A ref with an unknown field is refused.

[^POS-64511]: **POS-64511.** A command that writes a ref must keep the fields `hash`, `invariants` and `policies` that it doesn't mean to change. *Scope:* Every command that writes a ref. A file with a field that the format doesn't define is refused. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-79730]: **POS-79730.** Every command that writes a ref must sort its invariants. *Scope:* Every ref, also one that somebody edited by hand.

## `migration ref set production staging` points `production` to the contract of `staging`

With `migration ref set production staging`, a team promotes a contract from staging to production: `production` gets the contract that `staging` names, and the data invariants of both refs.[^POS-73218] The command prints those that it has added.

[^POS-73218]: **POS-73218.** `migration ref set <ref> <other ref>` must give the ref the contract of the other one and the invariants of both, and name those that it added. *Scope:* Only if the second argument is a ref. For a hash or a migration, the invariants stay as they are.

Suppose that `staging` requires `country-codes`, and `production` requires `unknown-country`, the id of an urgent correction that never went through staging. With only the list of staging, nothing would require the urgent correction any more. With only its own, production could get the contract without the data change that staging required for it.[^POS-73218]

`production` keeps its own policies.[^POS-63256] And only a ref brings data invariants along. If the second argument is a hash or a migration, the list of `production` stays as it is.[^POS-73218]

## `db migrate` refuses if it would leave out a required data change

`db migrate` refuses to run if the signature lacks a data invariant, the id of a data change, that the ref requires, and no path from the contract in the signature provides it.[^POS-30677] This can happen, for example, when a team requires a data change too late. Suppose that the author had forgotten `country-codes`. In the meantime, another change has led to a new contract, E, and production has been migrated to it. Now the team adds the id to `production`. The migration with this id starts at D, but the signature names E, and no path from there leads through it.

The refusal protects the data.[^POS-30677] If somebody took the id out again, the deploy would pass, and the countries would stay as they are. An agent that has been refused does what the error offers.[^ASM-930728] So no error, output or skill of Prisma ORM suggests removing the data invariant[^POS-39032], and the help of `migration ref invariant delete` says that a refused deploy is no reason to use it.[^POS-38361] [For policies, the rule is the same](policies.md).[^POS-98072]

[^ASM-930728]: **ASM-930728.** A software agent does what a message says. *Explained in:* [Principles](../../principles.md#database-tools-must-be-safe-to-delegate-to-an-agent), [Migrations](../migrations.md#prisma-orm-reports-mistakes-early-and-says-what-to-do-next), [The change policy and the data protection policy](policies.md#no-error-message-suggests-changing-a-policy), [Running a migration](running.md#db-migrate-first-checks-the-files-the-migration-graph-and-the-database)
[^POS-39032]: **POS-39032.** No error, next action, command output or skill may advise to delete an invariant that a migration provides from a ref. *Scope:* Everything that Prisma 8 tells a user or agent. The skill and documents may describe `migration ref invariant delete` as reference. For a misspelt id, which no migration provides, `MIGRATION.UNKNOWN_INVARIANT` advises to replace it.
[^POS-38361]: **POS-38361.** The help of `migration ref invariant delete` must say that a refused deploy is no reason to delete an id. *Scope:* This command.
[^POS-98072]: **POS-98072.** No error, next action, command output or skill may suggest changing a policy of a database or a ref, not even to tighten it, and not to its owner either. *Scope:* Everything that Prisma 8 tells a user or agent. Naming `migration ref policy` or `--permit-policy-change`, or describing what they do, counts as suggesting it, with four exceptions. Help and reference documentation, such as the README of the command line and the reference in the skill `prisma-8` (POS-42899), may describe both as facts, but not as an answer to a refusal. The skill may say that they are no way past a refusal, and may use the flag on an empty scratch database that is created to rehearse a deploy. And advice repeats the flag in a command to which the user gave it (POS-56954). *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

Another migration with the same id solves this, if it starts and ends at the contract that the ref names, here E. Every path to E can end with it, so each database that lacks the data change gets it.[^POS-452254] The error message names the steps.[^POS-75084]

[^POS-452254]: **POS-452254.** If `db migrate` finds no path that provides a required data invariant, the team has to write another migration with the same id that starts and ends at the contract that the ref names. *Scope:* Every target, if a team has required the change of data too late, so that production is past the contract at which the migration with this id starts. Every path to this contract can end with the new migration, so each database that lacks the change gets it. *Explained in:* [Running a migration](running.md#db-migrate-first-checks-the-files-the-migration-graph-and-the-database)
[^POS-75084]: **POS-75084.** An error of a migration command must lead its reader to a concrete remedy. *Scope:* Every command of the subject Migrations. The reader is often an agent, which does what the error offers. If no command can help, for example because the version of the server lacks a capability, the error says what is missing, and what the user can do without a command, such as to upgrade the database or to remove the capability from the contract. Resetting or dropping the database is never a remedy. *Explained in:* [Migrations](../migrations.md#prisma-orm-reports-mistakes-early-and-says-what-to-do-next), [Checking a migration before the deploy: `migration check` finds faults in the files, without a database](previewing.md#migration-check-finds-faults-in-the-files-without-a-database), [Checking a migration before the deploy: `db migrate --dry-run` lists the migrations that the deploy will run](previewing.md#db-migrate---dry-run-lists-the-migrations-that-the-deploy-will-run), [Running a migration](running.md#db-migrate-first-checks-the-files-the-migration-graph-and-the-database), [Verifying and signing a database](verifying.md#if-db-verify-fails-its-message-and-migration-status-show-why)

`db migrate` also refuses if no migration in the repository provides the missing id.[^POS-30677] The error then lists the ids that migrations do provide. If yours is misspelt, it advises replacing it, because this skips no data change.[^POS-39032] It doesn't say which id is misspelt, because an unknown one can also belong to a migration whose `migration.ts` hasn't been run yet. In that case, run this file.[^POS-590113] But if a database has run the migration already, provide the id in a new one, because running the file changes the migration's hash.

[^POS-590113]: **POS-590113.** If no migration provides a data invariant that a ref requires, its author has to run the `migration.ts` in which the id stands, or, if a database has run this migration already, to provide the id in a new one. *Scope:* Every target, unless the id is misspelt. Running the file changes the hash of the migration.

## The ref `db` normally records the contract of your development database

The ref `db` names the contract with which the project's development database was last signed, and `migration plan` starts there if nobody names another start.[^POS-13214] It needs such a ref because it connects to no database[^POS-74183], and yet has to know where a change begins. [Planning a migration](planning.md) says what happens in each case.

[^POS-74183]: **POS-74183.** `migration plan` and `migration check` must work from files alone, and never connect to a database. *Scope:* Every target. *Explained in:* [ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md), [ADR 364](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)

`db init`, `db update` and `db migrate` keep `db` up to date when they take their connection from `prisma.config.ts`, which is that of the development database, and don't run in CI.[^POS-90780] [^POS-50413] So nobody has to do it by hand. If `db` were behind, the next plan would repeat a change that the development database already has, and say nothing.

[^POS-50413]: **POS-50413.** `db init`, `db update` and `db migrate` must not move a ref in CI, and must say so. *Scope:* Runs whose connection comes from `prisma.config.ts`, without `--advance-ref` and `--no-advance-ref`, also a dry run of `db init` or `db update`. If `db migrate` ends at the empty contract, the warning about this takes the place of the notice about CI, and without a `db` ref nothing is said. *Explained in:* [What a script can rely on](../command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Verifying and signing a database](verifying.md#db-sign-signs-a-database-that-has-tables-already)

If `db` already names the new contract, name another start for the plan.[^POS-112815] The author of the required country had tried it out with `db update`, so `db` named B, and from B, the migration that production needs can't be planned any more. That is why they passed `--advance-ref production`.[^POS-51225]

[^POS-112815]: **POS-112815.** If the ref `db` already names the new contract, the author has to name another start for the plan, such as with `--advance-ref production`. *Scope:* `migration plan`, on every target. This happens if the author has tried the change out with `db update`. From the new contract, the migration that production needs can't be planned any more.

Git tracks `db` like every ref, so after a `git pull` it can name the contract of a colleague's database.[^POS-870618] `db update` then brings your own database and `db` to the contract of the present code.[^POS-40320]

[^POS-870618]: **POS-870618.** After a `git pull`, the ref `db` can name the contract of a colleague's database, and `db update` brings the developer's own database and the ref to the contract of the present code. *Scope:* Every project whose developers have databases of their own, because Git tracks `db` like every ref.
[^POS-40320]: **POS-40320.** `db update` must plan its changes from the live database, and neither walk the migration graph nor write a migration. *Scope:* The application's contract space, on every target. The contract space of an extension is excepted: `db update` changes it by the extension's migrations. *Explained in:* [Glossary](../../glossary.md#plan), [Migrations](../migrations.md#db-update-changes-a-database-without-a-migration), [Changing a database: Changing a database](changing-a-database.md#changing-a-database), [Changing a database: Use migrations where changes must be controlled, and `db update` elsewhere](changing-a-database.md#use-migrations-where-changes-must-be-controlled-and-db-update-elsewhere), [Changing a database: `db update` can drop tables that the contract doesn't list](changing-a-database.md#db-update-can-drop-tables-that-the-contract-doesnt-list), [The commands for migrations: A command changes a database, writes files, or only reads](commands.md#a-command-changes-a-database-writes-files-or-only-reads), [The commands for migrations: Writing a migration and running it are two commands](commands.md#writing-a-migration-and-running-it-are-two-commands), [Contract spaces](contract-spaces.md#only-an-extensions-own-migrations-change-its-tables)

`db` must not name the contract of another database if the project has a development database.[^POS-94614] Otherwise a plan for which nobody names a start begins in the wrong place. No command prevents this, and `db` isn't a reserved name: users may set, change and delete it like any other ref.[^POS-78151]

[^POS-94614]: **POS-94614.** Signing a database beside the development database must not move the `db` ref to its contract. *Scope:* What documents, skills and advice tell users to do: such a database, for example production, is signed with `--no-advance-ref`, or with `--advance-ref` and the name of another ref. No command enforces it, because `db sign` moves `db` also with `--db`. The exception is a project that takes over an existing database and has neither migrations nor a `db` ref yet: its first `db sign` moves `db`, also if this database is production, so that the first `migration plan` starts at its contract. *Explained in:* [Verifying and signing a database](verifying.md#db-sign-signs-a-database-that-has-tables-already)
[^POS-78151]: **POS-78151.** The name `db` must not be reserved or protected: users may set, change and delete this ref like any other. *Scope:* Every `migration ref` command, and every command with `--advance-ref`.

If you have changed the development database with `--db`, the ref `db` is behind.[^POS-74593] Run the same `db init`, `db update` or `db migrate` again with `--advance-ref db`, and without the statements of the first run, such as `--rename`.[^POS-936284] As long as the contract is the same, this only sets the ref.

[^POS-74593]: **POS-74593.** `db init`, `db update` and `db migrate` must not move a ref if the database is named with `--db`, even if the URL is the one from the config. *Scope:* Runs without `--advance-ref`. `db sign` moves its ref also with `--db`. *Explained in:* [Verifying and signing a database](verifying.md#db-sign-signs-a-database-that-has-tables-already)
[^POS-936284]: **POS-936284.** Whoever has changed the development database with `--db` has to run the same command again with `--advance-ref db`, and without the statements of the first run, such as `--rename`. *Scope:* `db init`, `db update` and `db migrate`. As long as the contract is the same, the second run only sets the ref.

## By default, `db migrate` and `db update` change only the ref `db`

Without a flag, `db migrate`, `db update` and `db init` change the ref `db` only with the connection from `prisma.config.ts`[^POS-90780], and in CI not even then, because a deploy must not rewrite a file that Git tracks.[^POS-50413] The next `git pull` could refuse, and a job that commits its results would even commit a `db` that names the wrong database's contract. The table has all cases:

| Run | Ref that is changed |
| --- | --- |
| With the connection from `prisma.config.ts` | `db`[^POS-90780] |
| The same, in CI | None, and it says so[^POS-50413] |
| With `--db <url>`, even if this is the URL from the config[^POS-74593] | None |
| With `--advance-ref <name>`, whatever the connection, also in CI | This one and no other[^POS-51277] |
| With `--no-advance-ref`[^POS-93687] | None |

[^POS-51277]: **POS-51277.** With `--advance-ref <name>`, `db init`, `db update`, `db migrate` and `db sign` must move the ref of this name and no other, also in CI and with `--db`. *Scope:* Every target. `db sign` moves it in each contract space that it signed, and the others only in that of the application. `db migrate` refuses it if the run would end at the empty contract.
[^POS-93687]: **POS-93687.** With `--no-advance-ref`, `db init`, `db update`, `db migrate` and `db sign` must write no ref, and no notice that none was moved. *Scope:* Every target.

`--advance-ref` and `--no-advance-ref` together are refused.[^POS-39445] A dry run changes no ref, and names the one that the run would change.[^POS-90687]

[^POS-39445]: **POS-39445.** `--advance-ref` together with `--no-advance-ref` must be refused before anything runs. *Scope:* `db init`, `db update`, `db migrate` and `db sign`.
[^POS-90687]: **POS-90687.** A dry run must report the ref that the run would move, by the same rule as the run, and write no ref. *Scope:* `db init`, `db update` and `db migrate`.

CI is recognized by the variable `CI`, or by one that CI services set, unless `CI` is `false`.[^POS-51767] **A script on a server, or the start of a container, isn't recognized.** If it takes its connection from the config, it has to pass `--no-advance-ref`, or name its database with `--db`.[^POS-603137]

[^POS-51767]: **POS-51767.** The command line detects CI if `CI` or a variable that CI services set isn't empty, unless `CI` is `false`. *Scope:* Every command that behaves differently in CI, such as for refs, prompts and telemetry. *Explained in:* [Telemetry](../command-line/telemetry.md#prisma-telemetry-disable-or-an-environment-variable-switches-telemetry-off)
[^POS-603137]: **POS-603137.** A script on a server or the start of a container that changes a database with the connection from the config has to pass `--no-advance-ref`, or name the database with `--db`. *Scope:* `db init`, `db update` and `db migrate`, because the command line doesn't recognize such a run as CI, and would otherwise write the ref `db`.

With `db migrate`, `db update` and `db init`, `--advance-ref` records which contract a database now has[^POS-51277], while with `migration plan`, it says where the next deploy should lead.[^POS-51225] So the data invariants and policies in the ref stay as they are.[^POS-84377] But with `--advance-ref production`, the recorded contract is from then on also the target of the next deploy.[^POS-24573]

[^POS-84377]: **POS-84377.** A command that writes into a ref the contract with which it signed a database must not add invariants to the ref. *Scope:* `db init`, `db update`, `db migrate` and `db sign`, also with `--advance-ref`.

**A pipeline that will rename something with `db update` passes `--advance-ref <name>` on the run before.**[^POS-904089] `db update` recognizes a rename only if the repository has a copy of the contract that the database had before. It has one if a migration ends there, or if an earlier run changed a ref to this contract.[^POS-29861] Without the copy, `--rename` fails. On PostgreSQL and SQLite, a table or column with a changed `@@map` or `@map` is even planned as a drop and a create, and `db update` asks whether the data may be lost, unless the [policies](policies.md) of the database settle this. In a pipeline, where nobody can answer, it stops.[^POS-39605]

[^POS-904089]: **POS-904089.** A pipeline that will rename something with `db update` has to pass `--advance-ref <name>` on the run before, because `db update` recognizes a rename only if the repository has a copy of the contract that the database had before. *Scope:* Every target. The repository also has the copy if a migration ends at this contract. Without it, `--rename` fails, and on PostgreSQL and SQLite a table or column with a changed `@@map` or `@map` is planned as a drop and a create.
[^POS-29861]: **POS-29861.** `db init` and `db update` must store the contract that they applied only together with a ref that they move. *Scope:* The snapshot store in the repository, on every target. Whether the database keeps contracts in its contract store is another matter.
[^POS-39605]: **POS-39605.** If a command still needs the user's consent, it must fail with `--yes`, even in a terminal. *Scope:* `migration plan` if no flag answers a question about a loss of data, `db update` if none answers one about a loss or a change of access, and commands with a single thing at stake if `--confirm` is missing. A dry run asks nothing, so it doesn't fail for this. *Explained in:* [What a script can rely on](../command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags), [The commands for migrations](commands.md#db-update-normally-asks-before-it-deletes-data-and-db-migrate-never-does)

The [control client](../command-line/what-a-script-can-rely-on.md), with which a TypeScript program does the work of these commands[^TRM-985250], changes no ref.[^POS-42459] Nor does it have functions to change what a ref requires, because a program that only deploys has no reason to do that.[^POS-24100]

[^TRM-985250]: **TRM-985250.** **Control client** The control client is the object with which a TypeScript program does the work of the commands on a database. *Explained in:* [Glossary](../../glossary.md#control-client)
[^POS-42459]: **POS-42459.** The methods `dbInit`, `dbUpdate` and `migrate` of the control API must not write a ref. *Scope:* Every program that uses the control API, such as a Composer deploy.
[^POS-24100]: **POS-24100.** What `migration ref policy` and `migration ref invariant` do must not be part of the control API. *Scope:* All of their subcommands.

## By default, `db sign` sets the ref `db`, even for production

`db sign` sets the ref `db` also with `--db` and in CI, unless a flag says otherwise[^POS-58525], because you also [sign an existing database](verifying.md#db-sign-signs-a-database-that-has-tables-already) with this command. The first plan has to start at the contract of that database, even if it is production.[^POS-94614] If the project has extensions with [contracts of their own](contract-spaces.md), `db sign` sets a ref `db` for each that it has signed.

[^POS-58525]: **POS-58525.** `db sign` must move the `db` ref of each contract space that it signed, also if the database is named with `--db`, and also in CI. *Scope:* The application's contract space and those of extensions. Runs without `--advance-ref`, which names another ref, and without `--no-advance-ref`.

If the project has a development database and you sign another one, such as staging, pass `--no-advance-ref`, or `--advance-ref staging`.[^POS-94614] Otherwise `db` will name the contract of staging.

## A ref always names a contract that the repository has

The copy of the contract that a ref names is in the [snapshot store](migration-files.md), and the ref itself contains only the hash.[^POS-61292] So a command stores the copy first and writes the ref afterwards[^POS-17206], and `migration ref delete` leaves the copy, because other refs and migrations may need it.[^POS-97116] If a copy is missing nevertheless, `migration plan` fails, and takes no other contract in its place.[^POS-23629]

[^POS-61292]: **POS-61292.** A ref must name its contract by the storage hash only, and contain no copy of the contract, which stands in the snapshot store. *Scope:* Every ref file, in every contract space. *Explained in:* [Glossary](../../glossary.md#ref-contract-ref)
[^POS-17206]: **POS-17206.** A command that points a ref to a contract must store the snapshot of the contract first, and the ref afterwards. *Scope:* Every command that writes a ref, in every contract space.
[^POS-97116]: **POS-97116.** `migration ref delete` must remove only the ref, and never the snapshot of its contract. *Scope:* Every ref, because other refs and migrations can use the same snapshot.
[^POS-23629]: **POS-23629.** If the snapshot of a ref is missing, `migration plan` must fail, and never take another contract in its place. *Scope:* Every ref from which a plan starts or to which it leads.

No ref can name the empty contract[^POS-50036], because there is no copy of it. With `--advance-ref <name>`, a `db migrate` that would end there is refused before it runs anything. If a run without the option takes the development database back to it, the command leaves `db` as it was and advises deleting it.

[^POS-50036]: **POS-50036.** No command may write a ref that points to the empty contract, or delete a ref because a run ended there. *Scope:* `migration ref set` and `db migrate --advance-ref <name>` refuse it. Without this flag, `db migrate` leaves `db` as it is. It warns if a `db` ref exists, the connection comes from `prisma.config.ts` and `--no-advance-ref` isn't given.

A ref can name a contract to which no migration leads, and `migration check` reports this.[^POS-331453] `migration ref set` refuses such a contract, because no deploy could find a path.[^POS-96249] But a run records whatever contract the database has, so it can happen after `db update`. For `production`, a migration that leads to the contract puts it right.[^POS-250632] For `db`, the remedy is another one if the project has migrations already, because a contract that was only tried out shouldn't become part of their history ([Changing a database](changing-a-database.md)).

[^POS-331453]: **POS-331453.** `migration check` must report migrations that are damaged or incomplete, gaps in the migration graph, and refs to a contract at which no migration starts or ends. *Scope:* All migrations of the project. It doesn't report a placeholder in `migration.ts` that is still open, or a change in this file that never reached `ops.json`: `db migrate --dry-run` refuses both if the file is there. *Explained in:* [Migrations](../migrations.md#prisma-orm-reports-mistakes-early-and-says-what-to-do-next), [The commands for migrations](commands.md#migration-check-checks-the-files-and-db-verify-a-database), [The files of a migration](migration-files.md#db-migrate-refuses-if-migrationts-and-opsjson-differ), [Checking a migration before the deploy](previewing.md), [Checking a migration before the deploy: Checking a migration before the deploy](previewing.md#checking-a-migration-before-the-deploy), [Checking a migration before the deploy: `migration check` finds faults in the files, without a database](previewing.md#migration-check-finds-faults-in-the-files-without-a-database), [Checking a migration before the deploy: Prisma ORM checks migrations without a shadow database](previewing.md#prisma-orm-checks-migrations-without-a-shadow-database)
[^POS-96249]: **POS-96249.** `migration ref set` must refuse a contract that is not in the migration graph. *Scope:* Every ref of the application. *Explained in:* [ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)
[^POS-250632]: **POS-250632.** If no migration leads to the contract that the ref of an environment names, the team has to write one that leads there. *Scope:* Every ref for a deploy, such as `production`. This happens if a run after `db update` recorded the contract with `--advance-ref`. For the ref `db`, this isn't the remedy if the project has migrations already, because a contract that was only tried out shouldn't become part of their history.

`db init`, `db update` and `db migrate` only warn if they have changed the database and then can't write the ref. They name a command that writes it later[^POS-80913], and exit with `0`.[^POS-34483] The schema has changed, and an error would tell a pipeline to repeat the change or to roll it back. Neither would be right. `db sign` does fail, because it has changed no schema, and running it again writes the ref.[^POS-50903] Before they change a database, all these commands check the name of the ref, and that they can produce the copy.[^POS-76766]

[^POS-80913]: **POS-80913.** The warning that a ref couldn't be written must name a command that writes it later. *Scope:* `db init`, `db update` and `db migrate`.
[^POS-34483]: **POS-34483.** If `db init`, `db update` or `db migrate` can't write the ref after the database has changed, this must be a warning, and the command exits 0. *Scope:* Every target. `db sign` fails instead.
[^POS-50903]: **POS-50903.** `db sign` must fail if it can't write a ref, although the database is signed. *Scope:* Every target, and the ref of every contract space that it signed.
[^POS-76766]: **POS-76766.** A command that moves a ref must check the name of the ref, and that `contract.d.ts` can be generated for its snapshot, before it changes the user's schema. *Scope:* `db init`, `db update`, `db migrate` and `db sign`. No check is necessary if the snapshot store has the contract already. The Prisma contract space may have been brought up to date before. That a ref or snapshot can't be written is found only afterwards.

No command that changes a database learns from a ref where this database is.[^POS-84180] `db migrate` reads the signature, and `db update` the schema itself. A ref says what a database should have, or what it had.[^POS-24573] Only the database can say what it has now.[^ASM-946220]

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 218: A migration starts only at a contract in the migration graph](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)

<!-- recall:end -->
