# ADR 364 — The command line never uses a shadow database

**Status:** Accepted
**Domain:** Migration System

## Decision

A *shadow database* is a temporary database that a migration tool creates, replays the migration history in, and reads back to learn what state the history produces. A *preflight* runs a migration somewhere other than its target, such as in a shadow database or in a copy of a real one, to see whether it works.

1. **No Prisma 8 command creates, asks for or replays migrations in a shadow database.** `migration plan` compares two contracts that are stored as files, and `db init` and `db update` read the database that they are about to change.
2. **A preflight doesn't belong in the core CLI.** None is built today, and no extension interface provides one. If one is built, it belongs to a database extension.

So a branch that adds a migration is checked without creating a database:

```bash
# On the pull request
prisma migration check          # reads only files: hashes, edges, contract snapshots, refs

# A preview, if the pipeline can read the production database. Not on pull requests from forks: their code could use the credential
prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_ONLY_URL"

# On merge
prisma db migrate --to production --db "$PRODUCTION_URL"
```

## Why

A tool whose migrations are SQL scripts needs a shadow database, because a script doesn't say what state it produces. The only way to learn it is to run every script somewhere. That costs each user a second database, the right to create one, and the same extensions and version in it as in production.

A Prisma 8 migration does say it. It names the contract it starts from and the contract it ends at, by storage hash, and both contracts are in the repository at `migrations/snapshots/<hash>/contract.json`. So `migration plan` compares two files, and what a replay would reconstruct is already there. `db init` and `db update` write no migration, so they have no history to replay. `db verify` finds drift by comparing the live database with the contract.

One thing these files don't show is whether the operations do what they promise. A replay would show it for its own, empty database. **Only the real apply shows it for the target and its data.** The runner starts when the database's contract signature matches the contract the migration starts from. It enforces each operation's prechecks and postchecks, checks the live schema of the application's contract space against the end contract, and doesn't advance the signature when a check fails. That schema check ignores objects the contract doesn't name, and not every target's runner checks the contract spaces of extensions ([Migration System](../subsystems/7.%20Migration%20System.md)).

Before the apply, two commands find other failures, and neither runs an operation:

- `migration check` proves that the files agree with each other.
- `db migrate --dry-run` refuses most of what the deploy would refuse before its first operation. It doesn't check the server's capabilities. Without access to the database there is no preview ([ADR 349](ADR%20349%20-%20A%20dry%20run%20takes%20exactly%20the%20inputs%20of%20the%20run%20it%20previews.md)).

## Consequences

- `migration plan` and `migration check` work offline.
- The accepted cost is that an operation that fails, fails at the deploy. Where the database runs DDL in a transaction, the apply rolls back; where it doesn't, the operations that ran stay.
- No revisit-if condition is recorded.

## Alternatives considered

- **Replay the history in a shadow database to plan a migration or to find drift,** as Prisma 7's `migrate dev` does. It reconstructs what each migration's contract snapshots already record.
- **A preflight in the core CLI,** `migration preflight`. One mode applied the migrations to a shadow database, ran the prechecks, postchecks and sample queries there, and dropped it. The other only ran `EXPLAIN`, for environments that may not create a database. It would find a failing operation before the deploy, but it brings back the shadow database that nothing else needs.
- **A hosted preflight as part of the core CLI's contract.** CI would upload a signed bundle of the contract, the migrations and their operations, and the service would apply it to a shadow database. Rejected for the same reason.

## Related

- [CI Integration § No shadow database](../subsystems/8.%20CI%20Integration.md#no-shadow-database): the whole pipeline.
- [ADR 028 — Migration Structure & Operations](ADR%20028%20-%20Migration%20Structure%20&%20Operations.md): what a migration records.
