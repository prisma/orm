# ADR 364 — The command line never uses a shadow database

**Status:** Accepted
**Domain:** Migration System

## Decision

A branch adds a migration. Its pipeline checks the migration without creating a database:

```bash
# On the pull request
prisma migration check          # reads only files: hashes, edges, contract snapshots, refs

# If the pipeline can read the production database, preview the deploy
prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_ONLY_URL"

# On merge
prisma db migrate --to production --db "$PRODUCTION_URL"
```

A *shadow database* is a temporary database that a migration tool creates, replays the migration history in, and reads back to learn what state the history produces.

**No Prisma 8 command creates, asks for or replays migrations in a shadow database.** `migration plan` compares two contracts that are stored as files, and `db init` and `db update` read the database that they are about to change. The CLI also has no `migration preflight` command, or any other that runs a migration somewhere else first to see whether it works. No option takes the URL of a shadow database.

## Why

A tool whose migrations are SQL scripts needs a shadow database, because a script doesn't say what state it produces. The only way to learn it is to run every script somewhere. That costs each user a second database, the right to create one, and the same extensions and version in it as in production.

A Prisma 8 migration does say it. It names the contract it starts from and the contract it ends at, by storage hash, and both contracts are in the repository at `migrations/snapshots/<hash>/contract.json`. So `migration plan` compares two files, and what a replay would reconstruct is already there. `db init` and `db update` write no migration; they compare the contract with the live database, so they have no history to replay.

What a replay would also show, whether the operations do what they promise, is checked elsewhere:

- `migration check` proves before the merge that the files agree with each other ([ADR 001](ADR%20001%20-%20Migrations%20as%20Edges.md), [Migration System](../subsystems/7.%20Migration%20System.md#integrity-checks-migration-check)).
- `db migrate --dry-run` reads the deploy's own database and refuses what the deploy would refuse before it runs any operation. A pipeline without access to that database has no preview, and the deploy is the check ([ADR 349](ADR%20349%20-%20A%20dry%20run%20takes%20exactly%20the%20inputs%20of%20the%20run%20it%20previews.md)).
- The runner enforces each operation's prechecks and postchecks while it applies the migration. It starts only when the database's contract signature matches the contract the migration starts from, and it doesn't advance the signature when the migration didn't produce the contract it names.

## Consequences

- `migration plan` and `migration check` work offline, in CI and on a laptop, with no database and no right to create one.
- Nothing runs a migration before its first real apply. A postcheck that fails, or data that a precheck doesn't expect, shows then. Where the database runs DDL in a transaction, the apply rolls back; where it doesn't, the operations that ran stay.
- *Preflight*, which means running a migration against a copy of a real database before the deploy, isn't built, and no extension interface provides it. If it is built, it belongs to a database extension and not to the core CLI: the extension would run the migration's `ops.json` against a fork of the target database, and report its timing and errors.
- No condition that would reopen this decision is recorded.

## Alternatives considered

- **Replay the history in a shadow database to plan a migration or to find drift,** as Prisma 7's `migrate dev` does. It reconstructs what each migration's contract snapshots already record.
- **A preflight job in the core CLI,** `migration preflight`, with two modes. One applied the migrations to a temporary database, which could be filled from fixtures or a snapshot, ran the checks and sample queries there, and dropped it. The other only ran `EXPLAIN`, for environments that may not create a database. Rejected as a core command: `migration plan` needs no database, and the operations' own checks are enforced during the real apply.
- **A hosted preflight service as part of the core CLI's contract.** CI would upload a signed bundle of the contract, the migrations and their compiled operations, and the service would apply it to an isolated branch database. Rejected for the core, for the same reasons. The service would never have read a user's repository or package manager, because that isn't secure or deterministic, nor fetched operations over the network, because of supply-chain risk.

## Related

- [CI Integration § No shadow database](../subsystems/8.%20CI%20Integration.md#no-shadow-database): the whole pipeline.
- [ADR 028 — Migration Structure & Operations](ADR%20028%20-%20Migration%20Structure%20&%20Operations.md): what a migration records.
