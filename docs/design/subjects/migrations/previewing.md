---
type: Subject Page
title: "Checking a migration before the deploy"
description: "What a team can find out about a migration before it is deployed: what `migration check` sees in the files, how `db migrate --dry-run` lists what a deploy will run, and which access it needs. Why there is no preview without the database, no shadow database and no trial service. For example: a dry run that passes doesn't promise that the deploy succeeds. What the run itself does belongs to \"Running a migration\"."
x-belongs-to: /design/subjects/migrations.md
---

# Checking a migration before the deploy

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

Two commands check a migration before it is deployed. `migration check` looks at the files in the repository, and `db migrate --dry-run` at the database that the deploy will change:

- **`migration check`** finds damaged files, gaps in the migration graph, and refs to a contract at which no migration starts or ends. If it fails, don't merge.
- **`db migrate --dry-run`** lists the migrations that the deploy will run, or says why the deploy would be refused. If it fails, don't merge and don't deploy. ([One rare case](#the-dry-run-db-migrate---dry-run-lists-the-migrations-that-the-deploy-will-run) is different.)

The deploy can still be refused if both pass, because the dry run doesn't check whether the server has every capability that the contract lists. And it can still fail, because neither command runs an operation. To know more beforehand, run `db migrate` against a copy of the real database.

A pipeline for pull requests runs both commands like this:

```bash
prisma contract emit && git diff --exit-code
prisma migration check
prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_ONLY_URL"
```

The first line fails if somebody has changed the models and not committed the [new contract](../data-contract/emitting.md).

The example is a pull request with the migration `tidy-parcels`. It leads from contract F to G, and converts the weight of a parcel from a text to a number. It also points the [ref](refs.md) `production` to G. An earlier migration, `add-tracking`, leads from E to F. It is merged but not deployed yet, so the production database is still at E.

## `migration check` finds faults in the files, without a database

`migration check` reads all migrations of the project. It finds a damaged file, for example, a snapshot that isn't the one that a migration names, or a ref to a contract at which no migration starts or ends. It also finds a gap: a migration starts at a contract to which no other one leads, and which isn't the empty contract. Perhaps somebody has deleted the one before it. A database that is past the gap can still go on, but the migrations before it no longer lead there. The command reports all faults at once, each with a remedy.

`migration check` needs only the repository. So it can run for every pull request, also for one from a fork, and a team should merge no pull request while it fails.

`migration check` can't prove that a migration really produces the schema of its contract, and nothing may present it as such a proof. Somebody would have to run the migration in a database for that. Whether the schema is right shows at the end of a run, and in [`db verify`](verifying.md).

`migration check` doesn't report two mistakes that an author makes easily: a placeholder in `migration.ts` that is still open, and a change in this file that never reached `ops.json`. The dry run refuses both, as long as `migration.ts` is there.

## The dry run, `db migrate --dry-run`, lists the migrations that the deploy will run

The dry run lists all migrations that lead this database to the target contract, and not only those of your pull request. For the pull request with `tidy-parcels`, these are two: `add-tracking` from E to F, which an earlier pull request has brought, and then `tidy-parcels` from F to G. What each migration does is in its `ops.json`.

The dry run previews exactly one run, and takes the same options as this run, besides `--config` and those for the output. So if you change a policy in the ref and will deploy [with `--permit-policy-change`](policies.md#a-changed-policy-takes-effect-in-a-database-only-with---permit-policy-change), give this flag to the dry run as well.

With two exceptions, the dry run is refused with the same error code as the deploy, if the deploy would be refused before its first operation. The message says what is missing. These are the exceptions:

- **The dry run passes, and the deploy is refused:** the contract requires a [capability](../../glossary.md#capability) that the server lacks, for example one that only a newer version has. On SQL databases, the deploy checks this, and the dry run doesn't. So when a pull request adds a capability to the contract, make sure yourself that production has it.
- **The dry run is refused, and the deploy isn't refused for this reason:** the code is `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`. You see it only on a database that you have used with a release candidate of Prisma 8. The deploy first brings Prisma ORM's own tables up to date there, and the dry run may change nothing. This is the only case in which you deploy although the dry run is refused.

## There is no dry run without the database

The dry run always reads the database that the deploy will change. A deploy starts at the contract in this database's signature. From there, it takes the way to the target contract, with those data changes that the ref requires and the signature doesn't list. Only the database has the signature. A ref says what a database should have, and not what it has.

We have decided against a preview without the database. So `db migrate --dry-run` and `migration status` have no `--from` with which you could name another start. For pipelines that can't reach production, a check was proposed that compares the ref on the main branch with the one in the pull request. In the example, these are F and G. But production is still at E. The check would show one migration, and the deploy would run two.

Such a check would also have to guess which data changes production has had, because only the signature lists them. If there were a way to know a database's contract and data changes without reading it, we would look at the decision again.

`migration graph` shows you the migrations without a database.

If your pipeline can't reach production, there is no preview, and the deploy itself is the check. With the one rare exception above, it refuses whatever the dry run would have refused, but only after the merge.

## The dry run needs only read access to Prisma ORM's own tables

The dry run writes nothing, takes none of the locks of a run, and reads only the tables in which Prisma ORM keeps its own records. So the job in the pipeline needs a role that may read these, and nothing of the application's data.

Run the dry run only for code that you trust, and not for pull requests from forks. The job holds a credential for production. The code of the pull request runs in the same job, and can use it.

## A dry run that passes doesn't promise that the deploy succeeds

A dry run can't tell you whether an operation will fail. It says which migrations will run, and runs none of them. So it can't find a row that an operation can't handle, or an error of the server, and it doesn't know what somebody else will change before the deploy. In production, for example, a few old parcels have the weight `1.2 kg`. `migration check` passes, the dry run passes, and the deploy fails, because PostgreSQL can't turn this into a number. No documentation, skill or output of Prisma ORM may present the dry run as a promise.

## Prisma ORM checks migrations without a shadow database, a second database in which they would be tried out

To check a migration, you need no *shadow database*, a temporary second database in which other tools run all migrations to find out which schema their scripts produce. Prisma ORM needn't find this out, because each migration names the contract to which it leads. And the trial would say little. In an empty database, no parcel weighs `1.2 kg`. So no part of Prisma ORM creates, manages or connects to a shadow database ([ADR 364](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)).

Prisma ORM also brings no service that evaluates a migration before the deploy, to find out whether it would fail. Such a service can be written as an extension, and we don't build into the core what can be an extension. It would also need a database to work in. If your project uses a database target or an extension with such a service, Prisma ORM hands it the migration and shows you the result. If it uses none, Prisma ORM says so when it is asked for such a check ([ADR 365](../../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)).

Prisma ORM relies on two other checks. `migration check` shows before the merge that the files fit together. And `db migrate` checks the database before and after the operations, and signs the database with the new contract only if the migration has succeeded. If you want to see beforehand how a migration deals with your data, make a copy of the database and run `db migrate` there. It would have found the `1.2 kg`.
