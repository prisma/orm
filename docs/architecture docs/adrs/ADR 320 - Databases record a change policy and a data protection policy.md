---
type: ADR
title: "Databases record a change policy and a data protection policy"
description: "Each database records whether migrations, or `db update`, `db init` and `db sign`, may change it, and whether it may lose data or widen access. Commands obey, except `db sign --force`. A ref declares the policies that its database should have. If they differ, the command refuses, and only `--permit-policy-change` writes the ref's policies. No error offers this flag unless the user gave it."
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

Whoever owns production applies the rule with explicit consent, and from then on the database itself refuses `db update`:

```text
$ prisma db migrate --to production --permit-policy-change --db $PROD
✔ Policies updated: change: migrate

$ prisma db update --db $PROD
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db update may not move it.
→ Author a migration with prisma migration plan, then apply it with prisma db migrate --db <url>.
```

## Decision

Every database records two policies about itself[^POS-51379], and every command that changes a database obeys them[^POS-86008]:

[^POS-51379]: **POS-51379.** Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository. *Applies to:* Every target. A ref only declares which policies its database should have.
[^POS-86008]: **POS-86008.** A command must refuse to change a database if the change policy doesn't permit the way that the command uses. *Applies to:* `db migrate` and a Composer deploy need `migrate`. `db init`, `db update`, their dry runs and `db sign` need `reconcile`. The policy of the database counts, or with `--permit-policy-change` the one that the ref declares. The only exception is `db sign --force`.

- a **change policy**: whether the database may be changed by walking the migration graph, by reconciling it directly with a contract, or by both;[^POS-86008]
- a **data protection policy**: whether a change may lose data, and whether it may widen who can read or write rows.[^POS-30974]

[^POS-30974]: **POS-30974.** The data protection policy of a database has the two settings `dataLoss` and `accessWidening`, and each has the level `forbidden`, `with-consent` or `permitted`. *Applies to:* Every target. A database and a ref file store the level with a prefix, such as `data-loss-forbidden` and `access-widening-with-consent`. `migration ref policy set` takes the short form.

The database records them in a table of its own (on MongoDB, a collection). A ref declares the policies its database should have. A command given a ref refuses to run when the two disagree[^POS-63024], and changes the database's policies only when told it may.[^POS-96283]

[^POS-63024]: **POS-63024.** A command that gets a ref must refuse, before it runs anything, if a policy setting that the ref declares differs from the one that the database has. *Applies to:* `db migrate --to <ref>`, `db update --to <ref>`, their dry runs and a Composer deploy with a ref, unless `--permit-policy-change` is given. `migration status --to <ref>` only reports it. A setting that the ref doesn't declare isn't compared.
[^POS-96283]: **POS-96283.** Only a run with `--permit-policy-change` may write the policies that a ref declares into the database, and only after its other changes have succeeded. *Applies to:* `db migrate`, `db update` and the control API, on every target. On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay.

## The two policies

Prisma 8 has two ways to change a database's schema:[^POS-19603]

[^POS-19603]: **POS-19603.** Prisma 8 must change a database's schema in one of two ways only: `migrate` runs the migrations on a path through the migration graph, and `reconcile` plans the operations that make the live schema satisfy a contract, and runs them. *Applies to:* The application's contract space, for every command, control API and deploy, on every target. The contract space of an extension is always changed by the extension's migrations. For the change policy, `db sign` counts as `reconcile`, although it changes no schema.

- **`migrate`** walks the migration graph: it runs, in order, the migrations in `migrations/` that lead from the contract the database's signature names to the target. `db migrate` and a Composer deploy do this.
- **`reconcile`** plans the operations that make the live database satisfy a contract, runs them, and then signs the database, which records that contract as the one the database is at. `db update` does this, and so does `db init`, which runs only the operations that add to the schema.[^POS-38172] `db sign` runs no operations: it checks that the schema satisfies the contract, and signs.

[^POS-38172]: **POS-38172.** `db init` must run only operations that add to the schema, and fail if the contract needs any other. *Applies to:* Every run of `db init`, on every target.

The **change policy** is the set of these strategies the database permits.[^POS-86008] A team that wants to control the schema changes of a database, above all to preserve its data, lets it permit only `migrate`.[^POS-83738] Then every schema change is a migration that can be reviewed before it runs. This is usual for production. No command knows whether a database is production, so the database has to record it.[^POS-96780]

[^POS-83738]: **POS-83738.** Documents, skills and advice must recommend migrations for a database whose schema changes have to be controlled, above all to preserve its data while the schema changes. *Applies to:* Every such database, usually production. The change policy `migrate` enforces it. The migration ledger is no criterion, because it is only a log.
[^POS-96780]: **POS-96780.** Only the policies that a database records may say which changes are permitted on it, and never whether it is production. *Applies to:* Every command that changes a database. Its URL, the name of its environment and its migration ledger play no part. With `--permit-policy-change`, the policies that the ref declares count.

The **data protection policy** has two settings, each with three levels:[^POS-30974]

| Setting | Levels |
|---|---|
| `dataLoss` | `data-loss-forbidden`, `data-loss-with-consent`, `data-loss-permitted`[^POS-30974] |
| `accessWidening` | `access-widening-forbidden`, `access-widening-with-consent`, `access-widening-permitted` |

**An operation loses data** when it drops a table or column, or changes a column's type in a way that loses values. These are the operations whose class is `destructive`.[^POS-38796]

[^POS-38796]: **POS-38796.** An operation loses data if its class is `destructive`, such as one that drops a table or column or changes a column's type in a way that loses values. *Applies to:* Every operation of a plan or a recorded migration, on every target.

**An operation widens access** when it changes who can read or write a model's rows, such as dropping a row-level security policy. Each target decides this from the structure of the operation, never from its label.[^POS-54708] The setting is called `accessWidening`, but under `forbidden` it refuses every such operation. Dropping a policy may narrow access or widen it, and nothing can tell which from the operation alone.[^POS-13400]

[^POS-54708]: **POS-54708.** Each target must decide from the structure of an operation, and never from its label, whether it changes who can read or write rows. *Applies to:* Every operation of a plan or a recorded migration, except raw SQL and data transforms, whose content isn't read. On PostgreSQL, these are the operations that disable row-level security or drop a policy. On the other targets, there are none.
[^POS-13400]: **POS-13400.** Dropping a row-level security policy counts as a change of access, also if it narrows the access. *Applies to:* PostgreSQL. It doesn't count if a policy that the same migration creates, under the same name or generated prefix, is still there when the migration ends.

**What a raw SQL operation or a data transform does is not read.** Such an operation loses data only if its recorded class is `destructive`, and it is never counted as changing access.[^POS-79931]

[^POS-79931]: **POS-79931.** Under the level `forbidden`, `db update` must refuse a change that loses data or widens access, even with `--delete` or `--allow`, and `db migrate` must refuse a run that contains a migration that does so. *Applies to:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. The level of the database counts, or with `--permit-policy-change` the one that the ref declares. A migration that copies the data elsewhere before it drops the original is refused, too: only `--rename`, or `--convert` in `migration plan`, avoids the loss. Raw SQL and a data transform count as a loss only if their recorded class is `destructive`, and never as a change of access.

**A recorded migration's operations are read back from `ops.json`,** so what the target recognizes them by is part of the recorded format.[^POS-69213] On PostgreSQL:

[^POS-69213]: **POS-69213.** The ids of the operations that disable row-level security, drop, create or rename a policy, and the classes of the last two, are part of the recorded format and must not change. *Applies to:* Operations in `ops.json` on PostgreSQL. `additive` is the class for creating a policy and `widening` for renaming one.

- Disabling row-level security and dropping a policy are recognized by the object they act on and the operation id that their factory builds. If the form of those ids changed, migrations recorded earlier would no longer be recognized. Their class is not used, because releases up to 8.0.0-rc.16 recorded them as `destructive`.
- A dropped policy is not an access change when a policy the same migration creates, under the same name or generated-name prefix, is still there when the migration ends.[^POS-13400]
- Creating a policy, and renaming a policy to its old name followed by `.rename`, have the same id and target. So the target also reads their recorded class, `additive` for the create and `widening` for the rename, and those classes are part of the recorded format as well.[^POS-69213]

The two policies are separate because they answer separate questions, and every combination occurs:

| | Data must be kept | Data is disposable |
|---|---|---|
| **`migrate` only** | Production | A staging database refilled from fixtures |
| **`migrate` and `reconcile`** | A shared development database | A local or test database |

A database that records no policy takes the defaults: `change: ["migrate", "reconcile"]`[^POS-86363], and `with-consent` for both data settings.[^POS-74908] `db update` then asks before it loses data, and `db migrate` runs a lossy migration, whose planned losses the user consented to when planning (a loss written by hand never was; see Consequences). These defaults are how Prisma behaved before policies existed.

[^POS-86363]: **POS-86363.** A database that records no change policy permits both `migrate` and `reconcile`. *Applies to:* Every target.
[^POS-74908]: **POS-74908.** A database that records no level for `dataLoss` or `accessWidening` has the level `with-consent` for it. *Applies to:* Every target.

## Where the policies live

**The database records the policies in force.** They are the database's policies, so they govern every contract space a command moves.[^POS-27439] They are stored in the same shape as a ref's `policies`:

[^POS-27439]: **POS-27439.** The policies of a database hold for every contract space that a command changes. *Applies to:* Every target. The signature of an extension's contract space carries no policies.

| Target | Where the policies are stored |
| --- | --- |
| PostgreSQL | The one row of `prisma.config`, in its `policies` column ([ADR 021](ADR%20021%20-%20Contract%20Signature%20Storage.md)) |
| SQLite, MySQL, MariaDB | The one row of `prisma_config`, in its `policies` column |
| MongoDB | The one document of the collection `prisma_config`, in its `policies` field[^POS-92096] |

[^POS-92096]: **POS-92096.** A database must store its policies in a table or collection of its own, and never in a contract signature. *Applies to:* The `policies` column of the one row in `prisma.config` on PostgreSQL and in `prisma_config` on SQLite, MySQL and MariaDB, and the field of the one document in `prisma_config` on MongoDB.

A database keeps a signature for each contract space, so a signature is the wrong place for something that describes the whole database. Every target keeps the policies in its config table or collection, as the table above shows.[^POS-92096] An extension space's signature never carries the policies. A setting the database does not record takes its default.

**A ref declares the policies its database should have.** A ref is a named pointer at a contract, kept in the repository at `migrations/<space>/refs/<name>.json`. Every key in `policies` is optional, and a ref declares nothing about a key it leaves out.[^POS-60968] [Refs](../../design/subjects/migrations/refs.md#who-changes-what-a-ref-declares) says who changes them, and how.

[^POS-60968]: **POS-60968.** Every setting in the `policies` of a ref is optional, and a ref declares nothing about a setting that it leaves out. *Applies to:* Every ref of the application.

Both copies exist for different readers. A command connected to a database must know the database's rules without a checkout of the repository, just as the signature records the contract hash so the database can describe itself ([ADR 021](ADR%20021%20-%20Contract%20Signature%20Storage.md)). A plan made offline against a ref must know the rules of the database that ref describes. The ref says what the database should have[^POS-24573], and the database's config what it has, as a ref and the signature do for contracts.

[^POS-24573]: **POS-24573.** A ref for an environment must say what its database should have: the contract, the data invariants and the policies. *Applies to:* Every ref of the application except `db`. `db init`, `db update`, `db migrate` and `db sign`, for example with `--advance-ref production`, write the contract with which they signed the database into the `hash` of a ref, and leave its invariants and policies, which go on saying what the database should have.

**Nothing is written to the migration ledger.**[^POS-16083] The ledger records applied migrations ([ADR 228](ADR%20228%20-%20Migration%20apply%20ledger%20is%20a%20per-migration%20journal.md)), and a policy change is not one. The ref file's history in version control records what was declared and when.

[^POS-16083]: **POS-16083.** A change of a database's policies must not be written to the migration ledger. *Applies to:* Every target.

## How a database's policies change

A command given a ref (`db migrate --to <ref>`, `db update --to <ref>`, a Composer deploy with a target ref) compares each setting the ref declares with the database's before it runs anything:[^POS-63024]

- **They agree:** the command runs under the database's policies.
- **They differ:** the command fails with `MIGRATION.POLICY_MISMATCH`.[^POS-63024]
- **They differ and the command was given `--permit-policy-change`** (control API: `permitPolicyChange`): the run is checked against the ref's policies[^POS-86008][^POS-79931], runs, and writes them into the database when it succeeds.[^POS-96283] If the policies are the only difference, it runs no operation, and writes the policies.[^POS-83068]

[^POS-83068]: **POS-83068.** If a run with `--permit-policy-change` has no migration or other change of the schema to make, it must run no operation, and write the policies. *Applies to:* `db migrate`, `db update` and the control API, on every target.

A command given no ref, or a ref that declares nothing, never changes a policy. A ref that declares nothing is accepted with `--permit-policy-change` and changes nothing. Given `--permit-policy-change` without a ref, the command fails with `CLI.INVALID_ARGUMENTS` before it connects, because there is nothing it could write.[^POS-43589]

[^POS-43589]: **POS-43589.** `--permit-policy-change` without a ref must fail before the command connects. *Applies to:* `db migrate`, `db update` and the control API. A ref that declares no policies is accepted, and changes nothing.

The consent is explicit because the command would otherwise override the policy that it enforces: an agent with an edited ref, or a branch deploying to a shared database, would loosen it without anyone deciding to. The consent is a flag on the deploy, not a separate command[^POS-66362], because a CI/CD pipeline can only deploy what is committed. So a reviewed change to the ref and the migration it allows ship in the same deploy.

[^POS-66362]: **POS-66362.** Prisma 8 must not have a command of its own, such as `db policy set`, that changes the policies of a database without a deploy or `db update` to a ref. *Applies to:* Every target. `migration ref policy` changes only the file of a ref.

A Composer deploy never gives that consent: Composer leaves every policy change to a person.[^POS-90889] It hands the ORM the ref, policies included, so a deploy to a ref whose policies differ from the database's fails with `MIGRATION.POLICY_MISMATCH`, runs no migration and changes no policy. (A setting that the ref stops declaring is not a difference: it is no longer compared, and the database keeps the value it records.)

[^POS-90889]: **POS-90889.** A Composer deploy must never consent to a change of policies. *Applies to:* Every deploy with Composer to a ref whose policies differ from the database's. A person runs `db migrate --to <ref> --permit-policy-change`, or `db update --to <ref> --permit-policy-change` if the ref doesn't permit `migrate`.

Whoever administers the database then runs `db migrate --to <ref> --permit-policy-change` against it, and the next deploy proceeds.[^POS-90889] Two things matter for this run:

- **It has to run from the commit being deployed,** because it also applies every migration pending up to the ref. It is checked against the ref's new policies. If they forbid a pending migration, the run is refused, and nothing is recorded until that migration is replaced.
- **A ref whose change policy lacks `migrate` is applied with `db update --to <ref> --permit-policy-change` instead.** After that, Composer cannot deploy that database at all, since every Composer deploy runs `db migrate`.

No error or advice offers the flag unless the user gave it in the command being repeated.[^POS-56954] Nor does anything suggest changing a policy in another way.[^POS-98072] ([Changing a database](../../design/subjects/migrations/changing-a-database.md#how-the-policies-change) says what counts as a suggestion.) Advice that repeats the user's command, or names the command the ref's policy permits, repeats the flag the user gave, and never adds it. An agent that has run out of ideas acts on whatever an error offers it, and an error that offered `--permit-policy-change` would have that agent loosen production's policy to get its deploy through. The flag is documented in the command's help and in the `prisma-8` skill, as reference and not as advice.[^POS-42899]

[^POS-56954]: **POS-56954.** Advice may print a command with `--permit-policy-change` only if the user gave this flag. *Applies to:* Every error, warning and next action.
[^POS-98072]: **POS-98072.** No error, next action, command output or skill may suggest changing a policy of a database or a ref, not even to tighten it, and not to its owner either. *Applies to:* Everything that Prisma 8 tells a user or agent. Naming `migration ref policy` or `--permit-policy-change`, or describing what they do, counts as suggesting it, with three exceptions. Help and reference documentation, such as the README of the command line and the reference in the skill `prisma-8`, may describe both as facts, but not as an answer to a refusal. The skill may say that they are no way past a refusal. And advice repeats the flag in a command to which the user gave it.
[^POS-42899]: **POS-42899.** The published skill must describe the `migration ref policy` commands and the flag `--permit-policy-change`. *Applies to:* The skill `prisma-8`, as reference beside the format of a ref file, and never as an answer to a refusal. That no error may suggest them is no reason to remove them from the skill.

The policies are written when the run succeeds, so a failed deploy never leaves a database with a loosened policy and none of the change that needed it. On PostgreSQL and SQLite the write is part of the run's transaction. On MySQL and MariaDB it is part of the transaction that writes the application's signature, and the changes to the schema are committed by then.[^POS-56630] MongoDB has no transaction around a run, so it writes the policies after the last migration and the application space's contract signature.[^POS-33283] When it then finds that another command moved that signature, it fails with `MIGRATION.CONCURRENT_CHANGE`, and the policies it wrote stay.

[^POS-56630]: **POS-56630.** New policies must be written in the same transaction as the contract signature of the application. *Applies to:* PostgreSQL, SQLite, MySQL and MariaDB. On PostgreSQL and SQLite this is the transaction of the whole run. On MySQL and MariaDB, the changes to the schema are committed by then.
[^POS-33283]: **POS-33283.** MongoDB must write new policies only after the last migration and the contract signature of the application. *Applies to:* MongoDB, for a run that changes policies.

Another process may change the policies while a command runs. A change that it made after the check is never overridden.[^POS-81969]

[^POS-81969]: **POS-81969.** A run must fail with `MIGRATION.CONCURRENT_CHANGE`, and never override the change, if another process has changed the policies since they were checked. *Applies to:* Every target. A target with a lock compares them under the lock before it changes the first contract space. MongoDB has none, so it compares them before and again after its writes, and reports the change without being able to prevent it.

- **Targets with a lock** compare the policies that the command checked with those the database records, while the runner holds its lock and before it applies the first space. They already do so for the contract hash.
- **MongoDB has no lock.** The runner compares the policies before the first space, and writes new ones only while its config still records the checked ones, with a compare-and-swap on the config document. After each write, it reads the other record again: a run that wrote a signature reads the policies, and a run that wrote policies reads the application signature ([ADR 190](ADR%20190%20-%20CAS-based%20concurrency%20and%20migration%20state%20storage%20for%20MongoDB.md)). When two commands cross, at least one fails with `MIGRATION.CONCURRENT_CHANGE`. The records already written stand, since the operations have run. So on MongoDB a concurrent change is reported rather than prevented.

## What each command enforces

| Command | Change policy | Data protection |
|---|---|---|
| `db migrate`, a Composer deploy | Needs `migrate` | Under `forbidden`, refuses a run containing a migration that loses data or widens access. Under `with-consent` and `permitted`, runs it.[^POS-69727] |
| `db update` | Needs `reconcile` | Under `forbidden`, refuses the change even with `--delete` or `--allow`.[^POS-79931] Under `with-consent`, asks.[^POS-10944] Under `permitted`, does not ask.[^POS-53894] |
| `db init` | Needs `reconcile`[^POS-86008] | Not checked: it runs only additive operations, which lose no data and, as defined above, do not change access.[^POS-62694] If a created policy is ever counted as widening access, this row must change. |
| `db sign` | Needs `reconcile`, except with `--force`[^POS-74780] ([ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)) | Not applicable: it changes no schema |
| `migration plan --to <ref>` | Not applicable | Refuses to write a plan the ref's declared settings forbid[^POS-29384] |

[^POS-69727]: **POS-69727.** Under the levels `with-consent` and `permitted`, `db migrate` runs a migration that loses data or widens access, without a question. *Applies to:* The settings `dataLoss` and `accessWidening`, also for a loss that somebody wrote into the migration by hand, on every target.
[^POS-10944]: **POS-10944.** Under the level `with-consent`, `db update` must have the user's consent to each operation that loses data or widens access before it runs anything. *Applies to:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails.
[^POS-53894]: **POS-53894.** Under the level `permitted`, `db update` runs an operation that loses data or widens access without a question. *Applies to:* The settings `dataLoss` and `accessWidening`, on every target.
[^POS-62694]: **POS-62694.** `db init` isn't checked against the data protection policy, because it only adds to the schema. *Applies to:* Every target. If the creation of a row-level security policy ever counts as a change of access, `db init` must be checked, too.
[^POS-74780]: **POS-74780.** `db sign --force` signs a database whose change policy permits only migrations, and must override nothing else: it still checks that the database matches the contract, and changes no schema and no policy. *Applies to:* Every target.
[^POS-29384]: **POS-29384.** `migration plan --to <ref>` must refuse to write a migration that the data protection policy declared by the ref forbids. *Applies to:* Settings that the ref declares, on every target.

A refusal by the change policy is `MIGRATION.CHANGE_POLICY_FORBIDS`; one by the data protection policy is `MIGRATION.DATA_PROTECTION_FORBIDS`.

The change policy governs `db sign` because it signs the database with whatever contract the schema satisfies, and this can take the database off its migration graph. It governs `db init` because that is a reconcile: it changes the schema without a migration and signs the database with the new contract. A database that records no policies takes the defaults, so adopting an existing database with `db sign` and creating one with `db init` are not refused. The policies are read whatever the signatures hold, so deleting the application space's signature does not loosen them.

When a database's signature names a contract that is not in the migration graph, the error and the `migration status` warning give the one recovery its change policy permits ([ADR 307](ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)): `db update` where `reconcile` is permitted and `db update` can reach the target, otherwise authoring migrations that bring the database back onto the graph.[^POS-10450] Four cases get other advice:[^POS-10450]

[^POS-10450]: **POS-10450.** If the database's signature names a contract that is not in the migration graph, the error must give the one way that the change policy permits: `db update` if it is permitted and can reach the target, or otherwise migrations that lead back into the graph. *Applies to:* The application's contract space, in `db migrate`, its dry run and the warning of `migration status`. If the database is at the target already, the error asks for a migration that ends there, whatever the policy permits. For an extension, it asks for a version of the extension that has the contract. If an earlier release gave the contracts other hashes, it leads to the upgrade instructions. If the policies can't be read, it recommends no command.

- A database that is at the target already needs a migration that ends there, whatever its policy permits.
- For the signature of an extension, the error asks for a version of the extension that has the contract.
- If an earlier release gave the contracts other hashes, the error leads to the upgrade instructions.
- If the policies cannot be read, no command is recommended.

## Consequences

- A ref file may carry `policies`, and every command that writes a ref keeps the fields it did not change.[^POS-64511]
- The framework owns the policies' stored form: its key, its parser, the comparison and the defaults. Targets write the value the framework gives them.[^POS-20512]
- Commands read the policies through one read of the database's configuration (`readDatabaseConfig` on the family instance), which returns one record for the whole database; each target fills it from where it stores the policies. No command takes the policies from a signature read[^POS-13027], and on PostgreSQL a signature read does not touch `prisma.config`, so a command that does not use the policies, such as `db verify`, needs no access to it.[^POS-63804] `migration status` shows the policies, but if the role may not read them, it warns only if a finding or its advice needs them. Otherwise it says that they couldn't be read, so that a pipeline's read-only role gets the rest of the report. Policies that it can read but that aren't valid are a fault in the database, so it always warns about those.[^POS-49172] A later per-database setting is another field of that record.
- Policies that cannot be parsed fail with `CONTRACT.DATABASE_POLICIES_CORRUPT`, and a `prisma.config` table the role may not read fails with `CONTRACT.DATABASE_POLICIES_READ_FAILED`; both name where the policies are recorded.[^POS-49172]
- MongoDB's guarded write of the policies is built from the framework's key and value lists, so it accepts exactly the stored values the framework would read as the checked policies.
- That a database, such as production, [changes only through migrations](../../design/subjects/migrations/changing-a-database.md#the-two-ways) becomes something it states about itself and the tools enforce.
- A refusal happens before the first operation on the user's schema runs.[^POS-35999] By then, the command has brought Prisma's own tables up to date. This is the one thing a refused command may change, and it comes first because the policies are read from those tables ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)).
- Under `forbidden`, `--delete` and `--allow` do not permit the change. Only a statement that says the change loses nothing changes the outcome: `--rename`, and in `migration plan` `--convert`. A migration that copies the data elsewhere and then drops the original still drops it, and is still refused.[^POS-79931] To drop data from such a database, its policy has to change first.
- Under `data-loss-with-consent` a migration that loses data runs. For the losses a migration `migration plan` wrote, the user consented when planning, since `migration plan` writes one only after the user consents, with `--delete` or at its prompt[^POS-70927]; that consent is only as good as the review the migration then had. A loss written by hand, in a migration from `migration new` or added to a planned migration's `migration.ts`, was never consented to, and one written and applied from a local checkout may never have been reviewed. Only `data-loss-forbidden` stops either.[^POS-69727]
- The policies stop mistakes, not deliberate workarounds. Anyone who can write the tables that record them, or who passes `--permit-policy-change` with an edited ref, can change them.
- Control policy ([ADR 224](ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)) is a different concept: it says whether Prisma may write a given database object.
- The names leave room for other kinds of change control later, such as which operation classes may run, or which running application versions must stay compatible during a change.

[^POS-64511]: **POS-64511.** A command that writes a ref must keep the fields `hash`, `invariants` and `policies` that it doesn't mean to change. *Applies to:* Every command that writes a ref. A file with a field that the format doesn't define is refused.
[^POS-20512]: **POS-20512.** The framework defines the keys, parser, comparison and defaults of the policies, and a target only stores and returns the value that it is given. *Applies to:* Every target.
[^POS-13027]: **POS-13027.** Commands must read the policies through the one read of the database's config, and never through a read of the signature. *Applies to:* Every command on every target.
[^POS-63804]: **POS-63804.** A command that doesn't use the policies must work with a role that may not read them. *Applies to:* Every command that needs no policies, such as `db verify`, and `migration status` unless one of its findings depends on them.
[^POS-49172]: **POS-49172.** A command that needs the policies must fail with an error that names where they are recorded if they are invalid or may not be read. *Applies to:* `CONTRACT.DATABASE_POLICIES_CORRUPT` for invalid ones and `CONTRACT.DATABASE_POLICIES_READ_FAILED` for unreadable ones. `migration status` warns instead: always if they are invalid, and if they are unreadable, only if a finding or its advice needs them.
[^POS-35999]: **POS-35999.** A command must check the policies of the database before it runs the first operation on the user's schema. *Applies to:* Every command that changes a database, on every target. Prisma's own tables may have been brought up to date before the check.
[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Applies to:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. It doesn't ask about a change of access, because the migration can be reviewed before it runs.

## Alternatives considered

- **Better error and documentation text only.** Rejected. A rule that exists only as prose is one an agent short of ideas will walk past. An agent that believed `db update` was only for local databases proposed resetting a shared development database whose data mattered; the text it read was wrong, and nothing in the tools contradicted it.
- **A single "protected" flag.** Rejected. It cannot describe a database whose data must be kept but which may be reconciled, such as a shared development database.
- **The contract signature names its ref, and the ref holds the rules**, as Rails records an environment name. Rejected: the database could not be read without the repository.
- **A deploy always applies its ref's policies.** Rejected: the command would override the policy it enforces.
- **A deploy that runs despite a mismatch and reports it as pending.** Rejected: the ref would stop describing its database, and plans made against it could be refused when applied.
- **Writing the new policies before the migrations run.** Rejected: on MongoDB a failed deploy would leave a loosened policy behind.
- **A ledger row for every policy change.** Rejected: the ledger holds applied migrations, its row shape has no upgrade path, and the ref file's history already records what was declared.
- **A separate `db policy set` command.** Rejected: a pipeline can only deploy, and a second way to change a policy is a second way around review.[^POS-66362]
- **The policies in the application space's signature, under `meta`**, as first built. Replaced on every target before `8.0.0`, and the signature no longer has a `meta`: a record that belongs to one space was the wrong place for the database's policies, and the tables could not be split after `8.0.0` ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)).
