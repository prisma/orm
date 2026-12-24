# ADR 307 — No recovery resets or drops a database

**Status:** Accepted. Which of the two ways below applies to a database follows from the change policy declared for it, or, when nobody declared one, from how it has been changed so far; the off-graph error advises only that way. When the database applied a migration this checkout lacks, the error first says how to get that migration back. See [ADR 320](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md).
**Date:** 2026-10-23

## Decision

No error, document or skill recommends resetting or dropping a database to fix a migration, contract signature or contract problem. Prisma 8 has no reset operation.

First check whether the database applied a migration that this checkout lacks. The usual reason is that another branch was deployed to it and is not merged here. Merging that branch brings the migration back, and the database keeps what it added.

Otherwise the database can always be moved, in one of two ways:

- **`db update`**, which plans the operations that make the live database satisfy a target contract, runs them, and signs the database. It is for a database whose migration history does not need to be kept: a local, development, staging or preview database, shared or not.
- **Authored migrations**, for a database that changes only through migrations, such as production.

The error for a database whose signature names a contract outside the migration graph follows that order. Here a production database, for which nobody declared a change policy, ran another branch's migration:

```text
✘ [MIGRATION.SIGNATURE_NOT_IN_GRAPH] The database has a migration that this checkout does not have
  why: The database applied 20261013T0910_waiting_list, which is not in this checkout. It is usually from another branch that was deployed and is not merged here. Its contract signature names 267755c4…, which no migration in migrations/app starts or ends at. The last contract it reached that is in the migration graph here is 9f1e02ab….
→ Fetch every branch: git fetch --all
→ Find the branch that has it (if git finds nothing, ask whoever deployed it): git log --all --source --oneline -- migrations/app/20261013T0910_waiting_list
→ Merge that branch up to the last commit that was deployed, or `main` once it is merged there. Later commits may be unfinished, and your deploy would release them: ask the branch's owner. The commit that added 20261013T0910_waiting_list has all that the database needs. Keep both sides' changes in the contract source, so nothing 20261013T0910_waiting_list added is lost. Then run `prisma contract emit`
→ Plan your change again on top, from 20261013T0910_waiting_list or the last migration the merge brought after it. Before you deploy, copy your data changes into its migration.ts, run that file, and if `production` deploys to this database, point it at the new migration with `prisma migration ref set production <new migration>`: prisma migration plan --from 20261013T0910_waiting_list --name <name>
→ Only if 20261013T0910_waiting_list was planned again under another name, or deleted on purpose: this database has been changed by migrations. Unless its history does not need to be kept, as for a preview database, author migrations that bring it back onto the graph: one from 9f1e02ab… to its current contract, then one from there to 4b1c…e09a. Commit them and deploy again.
```

The two ways to move the database come last because both take it to a contract without the other branch's work: `db update` drops that work, and so would a migration authored to the target. They are for a migration that no branch has any more, because it was planned again under another name or deleted on purpose.

The last action here is to author migrations, because nobody declared a change policy for this database and a migration changed it last. It is a preview of `db update` instead when the declared policy permits `db update`, or when nothing was declared and `db update` changed it last. This is advice, not a refusal: such a database still permits `db update`, and somebody who knows that its history does not need to be kept can use it ([ADR 354](ADR%20354%20-%20When%20no%20change%20policy%20is%20declared,%20recovery%20advice%20follows%20how%20the%20database%20was%20last%20changed.md)).

## Why

A reset loses data that no migration needs to lose. When any text allows one, an agent that has run out of ideas reaches for it, and a database whose data mattered is lost.

A reset is also never needed. `db update` moves a database to any contract it can name, whatever its contract signature says, asking before it loses data unless the database's data protection policy permits the loss. Authored migrations move a database whose changes must be reviewed. Between them they cover every state a database can be in, including a signature outside the migration graph, the case where a reset most often looks like the only option, because no migration can start from a contract outside the graph.

## Consequences

- The reset recoveries and the "auto-reset" development policy in [ADR 123](ADR%20123%20-%20Drift%20Detection,%20Recovery%20&%20Reconciliation.md) are superseded. Where ADR 123 lists a reset, use `db update` or an authored migration, chosen as above.
- A database whose data does not matter is still moved with `db update`, not reset. The rule has no exception for disposable data.
- [ADR 287](ADR%20287%20-%20Prisma%208%20has%20no%20db%20push%20to%20production.md) still holds: production changes only through migrations. Its wording that `db update` is for development only is superseded: `db update` is for any database whose migration history does not need to be kept.
- No revisit-if condition is recorded.

## Alternatives considered

- **A reset command for development databases.** Rejected: `db update` already moves any database to any contract it can name, and a reset command would be the option agents reach for on databases whose data matters.
- **Recommending a reset only where the data is disposable.** Rejected: neither the CLI nor an agent can tell from a connection whether a database's data matters.
