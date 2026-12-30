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

The decision names two ways to change a database. Each database records in its change policy which of them it permits[^POS-51379], and the error for a database outside the migration graph gives the one that it permits, except in the cases that [ADR 320](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md) names.[^POS-10450]

[^POS-51379]: **POS-51379.** Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository. *Applies to:* Every target. A ref only declares which policies its database should have.
[^POS-10450]: **POS-10450.** If the database's signature names a contract that is not in the migration graph, the error must give the one way that the change policy permits: `db update` if it is permitted and can reach the target, or otherwise migrations that lead back into the graph. *Applies to:* The application's contract space, in `db migrate`, its dry run and the warning of `migration status`. If the database is at the target already, the error asks for a migration that ends there, whatever the policy permits. For an extension, it asks for a version of the extension that has the contract. If an earlier release gave the contracts other hashes, it leads to the upgrade instructions. If the policies can't be read, it recommends no command.

## Decision

No error, document or skill recommends resetting or dropping a database to fix a migration, contract signature or contract problem. Prisma 8 has no reset operation.[^POS-37063] A database can be changed instead, in one of two ways:[^POS-19603]

[^POS-37063]: **POS-37063.** Prisma 8 must have no command that resets or drops a database, and no error, document or skill may recommend one to fix a problem with a migration, a signature or a contract. *Applies to:* Every database, also one whose data is disposable.
[^POS-19603]: **POS-19603.** Prisma 8 must change a database's schema in one of two ways only: `migrate` runs the migrations on a path through the migration graph, and `reconcile` plans the operations that make the live schema satisfy a contract, and runs them. *Applies to:* The application's contract space, for every command, control API and deploy, on every target. The contract space of an extension is always changed by the extension's migrations. For the change policy, `db sign` counts as `reconcile`, although it changes no schema.

- **`db update`**, which plans the operations that make the live database satisfy a target contract, runs them, and signs the database. It runs on every database whose change policy permits `reconcile`,[^POS-86008] and not only for local development: on a staging or preview database, too, shared or not.[^POS-76903]
- **Authored migrations**, for a database whose schema changes have to be controlled, above all to preserve its data. If its change policy permits only `migrate`, this is the only way.

[^POS-86008]: **POS-86008.** A command must refuse to change a database if the change policy doesn't permit the way that the command uses. *Applies to:* `db migrate` and a Composer deploy need `migrate`. `db init`, `db update`, their dry runs and `db sign` need `reconcile`. The policy of the database counts, or with `--permit-policy-change` the one that the ref declares. The only exception is `db sign --force`.
[^POS-76903]: **POS-76903.** No text may call `db update` a command for local databases or development only. *Applies to:* Documents, skills, help and messages, on every target. It runs on every database whose change policy permits `reconcile`, shared or not.

The commonest case is a database whose signature names a contract that is not in the migration graph:

```text
✘ [MIGRATION.SIGNATURE_NOT_IN_GRAPH] The database is at a contract that is not in the migration graph
  why: The database's contract signature names 267755c4…, which no migration in migrations/app starts or ends at. After 9f1e02ab…, the last graph contract it reached, it applied 20261013T0910_request_description, which is no longer on disk.
→ db update moves the database without a reset, and asks before losing data unless the database permits it. Preview the changes: prisma db update --to 4b1c…e09a --dry-run --db <url>
→ Reconcile the database: prisma db update --to 4b1c…e09a --db <url>
```

Here the error gives `db update`, because this database's change policy permits it and `db update` can reach the target. On a database whose change policy permits only `migrate`, the error says instead to author migrations from 9f1e02ab… to the database's contract and on to the target, and to deploy again.[^POS-10450]

## Why

A reset loses data that no migration needs to lose. When any text allows one, an agent that has run out of ideas reaches for it, and a database whose data mattered is lost.

A reset is also not needed. `db update` makes the schema satisfy any contract it can name, whatever the contract signature says[^POS-69522], asking before it loses data[^POS-10944] unless the database's data protection policy permits the loss.[^POS-53894] Where only migrations are permitted, somebody can write the ones that are missing. Both ways also work if the signature is outside the migration graph. There, a reset most often looks like the only option, because no migration can start from a contract outside the graph. But a migration from the last contract in the graph to the database's contract brings this contract into the graph.

[^POS-69522]: **POS-69522.** `db update` must not refuse a database because of the contract that its signature names, also if that contract is not in the migration graph. *Applies to:* The application's signature in every database whose change policy permits `reconcile`, on every target. An extension's signature has to be in the graph of the extension.
[^POS-10944]: **POS-10944.** Under the level `with-consent`, `db update` must have the user's consent to each operation that loses data or widens access before it runs anything. *Applies to:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails.
[^POS-53894]: **POS-53894.** Under the level `permitted`, `db update` runs an operation that loses data or widens access without a question. *Applies to:* The settings `dataLoss` and `accessWidening`, on every target.

## Consequences

- The reset recoveries and the "auto-reset" development policy in [ADR 123](ADR%20123%20-%20Drift%20Detection,%20Recovery%20&%20Reconciliation.md) are superseded. Where ADR 123 lists a reset, use `db update` or an authored migration, chosen as above.
- A database whose data does not matter is still changed with `db update` or migrations, not reset. The rule has no exception for disposable data.[^POS-37063]
- No condition for reopening this decision is recorded.

## Alternatives considered

- **A reset command for development databases.** Rejected: `db update` already makes a database satisfy any contract it can name, and a reset command would be the option agents reach for on databases whose data matters.
- **Recommending a reset only where the data is disposable.** Rejected: neither the CLI nor an agent can tell from a connection whether a database's data matters.
