# ADR 307 — No recovery resets or drops a database

**Status:** Accepted. Which of the two ways applies to a database is recorded by the database itself, as its change policy, and the off-graph error gives only the way it permits, after the way back to a migration this checkout lacks, when there is one. See [ADR 320](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md).
**Date:** 2026-10-23

## Decision

No error, document or skill recommends resetting or dropping a database to fix a migration, contract signature or contract problem. Prisma 8 has no reset operation. A database can always be moved, in one of two ways:

- **`db update`**, which plans the operations that make the live database satisfy a target contract, runs them, and signs the database. It is for a database whose migration history does not need to be kept: a local, development, staging or preview database, shared or not.
- **Authored migrations**, for a database that changes only through migrations, such as production.

Before either, look for the migration. The commonest case is a database whose signature names a contract that is not in the migration graph because another branch was deployed to it and is not merged here:

```text
✘ [MIGRATION.SIGNATURE_NOT_IN_GRAPH] The database has a migration that this checkout does not have
  why: The database applied 20261013T0910_waiting_list, which is not in this checkout. Its contract signature names 267755c4…, which no migration in migrations/app starts or ends at. The last contract it reached that is in the migration graph here is 9f1e02ab….
→ 20261013T0910_waiting_list is probably from another branch that was deployed and is not merged here. If git finds nothing, ask whoever deployed it. If it names your own branch, pull it, unless you planned 20261013T0910_waiting_list again or deleted it there. Find the branch: git fetch --all && git log --all --source --oneline -- migrations/app/20261013T0910_waiting_list
→ Merge that branch, or `main` once it is merged there, and keep both sides' changes in the contract source, so nothing 20261013T0910_waiting_list added is lost. Then run `prisma contract emit`, plan your change again on top of it with `prisma migration plan --from 20261013T0910_waiting_list --name <name>`, point the ref at the new migration with `prisma migration ref set production <new migration>`, and deploy again.
→ Only if you planned 20261013T0910_waiting_list again under another name, or deleted it on purpose: db update moves the database to the target, and drops everything the target contract does not have, with its rows. Preview the changes: prisma db update --to production --dry-run --db <url>
```

Merging brings the migration back, so the database is on the graph again and keeps what the migration added. Both ways to move the database would take it to a contract without the other branch's work: `db update` drops that work, and so would a migration authored to the target. So they come last, for a migration no other branch has: one you planned again under another name, or deleted on purpose. Here the last action is `db update`, because this database's change policy permits it and `db update` can reach the target; on a database that changes only through migrations, it says instead to author migrations from 9f1e02ab… to the database's contract and on to the target, and to deploy again.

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
