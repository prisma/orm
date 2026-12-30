---
type: ADR
title: "No recovery resets or drops a database"
description: "No error, document or skill advises resetting or dropping a database to repair it, not even if its data is disposable, and Prisma 8 has no command for this. A database can be changed instead: by `db update` if its change policy permits that, and otherwise by migrations that somebody writes."
x-presents: [POS-37063, POS-86008]
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/errors.md"
  - "/design/subjects/declined-features.md"
---

# ADR 307 — No recovery resets or drops a database

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-10-23

## Decision

No error, document or skill recommends resetting or dropping a database to fix a migration, contract signature or contract problem, not even if its data is disposable. Prisma 8 has no reset operation.[^POS-37063] A database can be changed instead, by one of the two strategies:[^POS-19603]

[^POS-37063]: **POS-37063.** Prisma 8 must have no command that resets or drops a database, and no error, document or skill may recommend one to fix a problem with a migration, a signature or a contract. *Applies to:* Every database, also one whose data is disposable.
[^POS-19603]: **POS-19603.** Prisma 8 must change a database's schema by one of two strategies only: `migrate` runs the migrations on a path through the migration graph, and `reconcile` plans the operations that make the live schema satisfy a contract, and runs them. *Applies to:* The application's contract space, for every command, control API and deploy, on every target. The contract space of an extension is always changed by the extension's migrations. For the change policy, `db sign` counts as `reconcile`, although it changes no schema.


- **`reconcile`, with `db update`.** It plans the operations that make the live database satisfy a contract, runs them, and signs the database. It isn't only for local development.[^POS-76903]
- **`migrate`, with `db migrate`.** It runs the migrations in the repository, which are planned with `migration plan`. They are for a database whose schema changes have to be controlled, above all to preserve its data.

[^POS-76903]: **POS-76903.** No text may call `db update` a command for local databases or development only. *Applies to:* Documents, skills, help and messages, on every target. It runs on every database whose change policy permits `reconcile`, shared or not.


Each database records in its change policy which strategies it permits.[^POS-51379] A database that records none permits both, and then `db update` is the shorter way. If the policy permits only `migrate`, it has to be migrations.

[^POS-51379]: **POS-51379.** Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository. *Applies to:* Every target. A ref only declares which policies its database should have.


The commonest case is a database whose signature names a contract that is not in the migration graph:

```text
✘ [MIGRATION.SIGNATURE_NOT_IN_GRAPH] The database is at a contract that is not in the migration graph
  why: The database's contract signature names 267755c4…, which no migration in migrations/app starts or ends at. After 9f1e02ab…, the last graph contract it reached, it applied 20261013T0910_request_description, which is no longer on disk.
→ db update moves the database without a reset, and asks before losing data unless the database permits it. Preview the changes: prisma db update --to 4b1c…e09a --dry-run --db <url>
→ Reconcile the database: prisma db update --to 4b1c…e09a --db <url>
```

The error gives `db update` if the change policy permits it and `db update` can reach the target. Otherwise, it says to author migrations from 9f1e02ab… to the database's contract and on to the target, and to run `db migrate` again.[^POS-10450] The [Migration System page](../subsystems/7.%20Migration%20System.md#recovery-affordances) has the cases with other advice.

[^POS-10450]: **POS-10450.** If the database's signature names a contract that is not in the migration graph, the error must give the one way that the change policy permits: `db update` if it is permitted and can reach the target, or otherwise migrations that lead back into the graph. *Applies to:* The application's contract space, in `db migrate`, its dry run and the warning of `migration status`. If the database is at the target already, the error asks for a migration that ends there, whatever the policy permits. For an extension, it asks for a version of the extension that has the contract. If an earlier release gave the contracts other hashes, it leads to the upgrade instructions. If the policies can't be read, it recommends no command.


## Why

A reset loses data that no migration needs to lose. When any text allows one, an agent that has run out of ideas reaches for it, and a database whose data mattered is lost.

There is also another way, even in the case above, where a reset most often looks like the only option:

- **If the database permits `reconcile`, `db update` works,** whatever contract the signature names, because it plans from the live schema.[^POS-69522] The data protection policy says whether it asks before it loses data,[^POS-10944] refuses, or goes ahead.
- **If it permits only `migrate`, migrations can lead back into the graph.** One from the last graph contract that the database reached to its present contract puts this contract into the graph, and the next one can start there. This needs the present contract, with the hash that the signature names. If it is no longer in Git, only PostgreSQL offers more: its [contract store](../../design/glossary.md#contract-store) can have it, and `contract infer` can derive a contract from the database, which may have another hash.

[^POS-69522]: **POS-69522.** `db update` must not refuse a database because of the contract that its signature names, also if that contract is not in the migration graph. *Applies to:* The application's signature in every database whose change policy permits `reconcile`, on every target. An extension's signature has to be in the graph of the extension.
[^POS-10944]: **POS-10944.** Under the level `with-consent`, `db update` must have the user's consent to each operation that the setting covers before it runs anything. *Applies to:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails.

**If a database permits only `migrate`, and its present contract can't be found, no recovery is recorded.** This is always so on the other targets once the contract is no longer in Git. A reset is still not advised then.


## Consequences

- The reset recoveries and the "auto-reset" development policy in [ADR 123](ADR%20123%20-%20Drift%20Detection,%20Recovery%20&%20Reconciliation.md) are superseded. Where ADR 123 lists a reset, use `db update`, or migrations if the change policy permits only these.

## Alternatives considered

- **A reset command for development databases.** Rejected: `db update` already does what it would be for, and a reset command would be the option agents reach for on databases whose data matters.
- **Recommending a reset only where the data is disposable.** Rejected: neither the CLI nor an agent can tell whether a database's data matters. A policy that permits losing data doesn't say that all of it is worthless, and `db update` drops only what has to go.
