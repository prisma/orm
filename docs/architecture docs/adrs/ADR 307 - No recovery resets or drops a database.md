---
type: ADR
title: "No recovery resets or drops a database"
description: "No error, document or skill advises resetting or dropping a database to repair it, not even if its data is disposable, and Prisma 8 has no command for this. A database is always moved: by `db update` if its migration history doesn't need to be kept, otherwise by migrations that somebody has written. The change policy recorded in the database says which of the two applies."
x-presents: [POS-37063, POS-83738, POS-76903, POS-86008]
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/errors.md"
  - "/design/subjects/declined-features.md"
---

# ADR 307 — No recovery resets or drops a database

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-10-23

Which of the two ways applies to a database is recorded by the database itself, as its change policy[^POS-51379], and the off-graph error gives the one way it permits, except in the cases that ADR 320 names. See [ADR 320](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md).[^POS-10450]

[^POS-51379]: **POS-51379.** Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository. *Applies to:* Every target. A ref only declares which policies its database should have.
[^POS-10450]: **POS-10450.** If the database's signature names a contract that is not in the migration graph, the error must give the one way that the change policy permits: `db update` if it is permitted and can reach the target, or otherwise migrations that lead back into the graph. *Applies to:* The application's contract space, in `db migrate`, its dry run and the warning of `migration status`. If the database is at the target already, the error asks for a migration that ends there, whatever the policy permits. For an extension, it asks for a version of the extension that has the contract. If an earlier release gave the contracts other hashes, it leads to the upgrade instructions. If the policies can't be read, it recommends no command.

## Decision

No error, document or skill recommends resetting or dropping a database to fix a migration, contract signature or contract problem. Prisma 8 has no reset operation.[^POS-37063] A database can always be moved, in one of two ways:[^POS-19603]

[^POS-37063]: **POS-37063.** Prisma 8 must have no command that resets or drops a database, and no error, document or skill may recommend one to fix a problem with a migration, a signature or a contract. *Applies to:* Every database, also one whose data is disposable.
[^POS-19603]: **POS-19603.** Prisma 8 changes a database to another contract in one of two ways only: `migrate` runs the migrations of the migration graph, and `reconcile` compares the live database with a contract and runs the difference. *Applies to:* The application's contract space, for every command, control API and deploy, on every target. The contract space of an extension is always changed by the extension's migrations.

- **`db update`**, which plans the operations that make the live database satisfy a target contract, runs them, and signs the database. It is for a database whose migration history does not need to be kept: a local, development, staging or preview database, shared or not.[^POS-76903]
- **Authored migrations**, for a database that changes only through migrations, such as production.[^POS-83738]

[^POS-76903]: **POS-76903.** `db update` is for every database whose migration history doesn't have to be kept, and not only for local or development databases. *Applies to:* Local, development, staging and preview databases, shared or not, on every target.
[^POS-83738]: **POS-83738.** A database whose migration history has to be kept must change only by migrations, and never by `db update`. *Applies to:* Production and every other database whose migration history has to be kept, on every target.

The commonest case is a database whose signature names a contract that is not in the migration graph:

```text
✘ [MIGRATION.SIGNATURE_NOT_IN_GRAPH] The database is at a contract that is not in the migration graph
  why: The database's contract signature names 267755c4…, which no migration in migrations/app starts or ends at. After 9f1e02ab…, the last graph contract it reached, it applied 20261013T0910_request_description, which is no longer on disk.
→ db update moves the database without a reset, and asks before losing data unless the database permits it. Preview the changes: prisma db update --to 4b1c…e09a --dry-run --db <url>
→ Reconcile the database: prisma db update --to 4b1c…e09a --db <url>
```

Here the error gives `db update`, because this database's change policy permits it and `db update` can reach the target; on a database that changes only through migrations, the error says instead to author migrations from 9f1e02ab… to the database's contract and on to the target, and to deploy again.[^POS-10450]

## Why

A reset loses data that no migration needs to lose. When any text allows one, an agent that has run out of ideas reaches for it, and a database whose data mattered is lost.

A reset is also never needed. `db update` moves a database to any contract it can name, whatever its contract signature says[^POS-69522], asking before it loses data[^POS-10944] unless the database's data protection policy permits the loss.[^POS-53894] Authored migrations move a database whose changes must be reviewed. Between them they cover every state a database can be in, including a signature outside the migration graph, the case where a reset most often looks like the only option, because no migration can start from a contract outside the graph.

[^POS-69522]: **POS-69522.** `db update` must not refuse a database because of the contract that its signature names, also if that contract is not in the migration graph. *Applies to:* The application's signature in every database whose change policy permits `reconcile`, on every target. An extension's signature has to be in the graph of the extension.
[^POS-10944]: **POS-10944.** Under the level `with-consent`, `db update` must have the user's consent to each operation that loses data or widens access before it runs anything. *Applies to:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails.
[^POS-53894]: **POS-53894.** Under the level `permitted`, `db update` runs an operation that loses data or widens access without a question. *Applies to:* The settings `dataLoss` and `accessWidening`, on every target.

## Consequences

- The reset recoveries and the "auto-reset" development policy in [ADR 123](ADR%20123%20-%20Drift%20Detection,%20Recovery%20&%20Reconciliation.md) are superseded. Where ADR 123 lists a reset, use `db update` or an authored migration, chosen as above.
- A database whose data does not matter is still moved with `db update`, not reset. The rule has no exception for disposable data.[^POS-37063]
- No revisit-if condition is recorded.

## Alternatives considered

- **A reset command for development databases.** Rejected: `db update` already moves any database to any contract it can name, and a reset command would be the option agents reach for on databases whose data matters.
- **Recommending a reset only where the data is disposable.** Rejected: neither the CLI nor an agent can tell from a connection whether a database's data matters.
