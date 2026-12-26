# ADR 307 — No recovery resets or drops a database

**Status:** Accepted. Which of the two ways applies to a database is recorded by the database itself, as its change policy, and the off-graph error gives the one way it permits. See [ADR 320](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md).
**Date:** 2026-10-23

## Decision

No error, document or skill recommends resetting or dropping a database to fix a migration, contract signature or contract problem. Prisma 8 has no reset operation. A database can always be moved, in one of two ways:

- **`db update`**, which plans the operations that make the live database satisfy a target contract, runs them, and signs the database. It is for a database whose migration history does not need to be kept: a local, development, staging or preview database, shared or not.
- **Authored migrations**, for a database that changes only through migrations, such as production.

The commonest case is a database whose signature names a contract that is not in the migration graph:

```text
✘ [MIGRATION.SIGNATURE_NOT_IN_GRAPH] The database is at a contract that is not in the migration graph
  why: The database's contract signature names 267755c4…, which no migration in migrations/app starts or ends at. After 9f1e02ab…, the last graph contract it reached, it applied 20261013T0910_request_description, which is no longer on disk.
→ db update moves the database without a reset, and asks before losing data unless the database permits it. Preview the changes: prisma db update --to 4b1c…e09a --dry-run --db <url>
→ Reconcile the database: prisma db update --to 4b1c…e09a --db <url>
```

Here the error gives `db update`, because this database's change policy permits it and `db update` can reach the target; on a database that changes only through migrations, the error says instead to author migrations from 9f1e02ab… to the database's contract and on to the target, and to deploy again.

The rule isn't limited to migration, contract signature and contract problems: Prisma never tells a user to drop, empty or reset their database. When no other way out seems to exist, our tools have failed the user. That is a fault in Prisma to report and repair, not a reason for an exception. A scratch database that somebody creates only for a check, such as a deploy rehearsal, may still be dropped afterwards.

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
