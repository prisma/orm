# ADR 364 — The command line never uses a shadow database

**Status:** Accepted
**Domain:** Migration System

## Decision

A *shadow database* is a temporary database that a migration tool creates, replays the migration history in, and reads back to learn what state the history produces. A *preflight* evaluates a migration somewhere other than its target before the deploy.

1. **Neither the Prisma CLI nor Prisma ORM ever creates, manages or talks to a shadow database.** Nothing in them knows that one exists. No command asks for its URL, and no package fills one, replays migrations in one or drops one.
2. **A preflight is the work of a service, and the CLI only hands it the migration.** The Prisma platform is meant to provide such a service, and users reach it through the CLI. A target, an extension package or another general extension mechanism gives the CLI the capability to contact the service and deliver a migration to it. How the service evaluates the migration, and in which database, is its own affair.

**Not built yet:** the service, the capability and a command that uses it.

What works today needs no second database:

```bash
# On the pull request
prisma migration check          # reads only files: hashes, edges, contract snapshots, refs

# A preview, if the pipeline can read the production database. Not on pull requests from forks: their code could use the credential
prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_ONLY_URL"

# On merge
prisma db migrate --to production --db "$PRODUCTION_URL"
```

## Why

### Planning needs no shadow database

A tool whose migrations are SQL scripts needs one, because a script doesn't say what state it produces. The only way to learn it is to run every script somewhere. That costs each user a second database, the right to create one, and the same extensions and version in it as in production.

A Prisma 8 migration does say it. It names the contract it starts from and the contract it ends at, by storage hash, and both contracts are in the repository at `migrations/snapshots/<hash>/contract.json`. So `migration plan` compares two files. `db init` and `db update` write no migration, so they have no history to replay. `db verify` finds drift by comparing the live database with the contract.

### A preflight is still worth having

These files don't show whether the operations do what they promise. Today, only the real apply shows that. The runner starts when the database's contract signature matches the contract the migration starts from. It enforces each operation's prechecks and postchecks, checks the live schema of the application's contract space against the end contract, and doesn't advance the signature when a check fails. That schema check ignores objects the contract doesn't name, and not every target's runner checks the contract spaces of extensions ([Migration System](../subsystems/7.%20Migration%20System.md)).

Before the apply, two commands find other failures, and neither runs an operation:

- `migration check` proves that the files agree with each other.
- `db migrate --dry-run` refuses most of what the deploy would refuse before its first operation. It doesn't check the server's capabilities. Without access to the database there is no preview ([ADR 349](ADR%20349%20-%20A%20dry%20run%20takes%20exactly%20the%20inputs%20of%20the%20run%20it%20previews.md)).

A preflight service closes that gap: it can find an operation that fails before the deploy does.

### How the two fit together

The service has the database, and the CLI has the migration. A migration already carries everything the CLI has to deliver: its operations, and the contracts it starts from and ends at. So the CLI needs to know only how to reach a service, and that is a capability somebody else provides.

The CLI already finds optional features in this way ([ADR 207](ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)). The module `control-capabilities` declares an interface for each one, such as `OperationPreviewCapable`, and the CLI asks the configured family or target whether it has it. A command whose capability is missing says so, and names the capability. **Not built yet:** an extension package can't provide such a capability today, because the CLI asks only the family and the target.

## Consequences

- `migration plan` and `migration check` work offline.
- Until there is a preflight service, an operation that fails, fails at the deploy. Where the database runs DDL in a transaction, the apply rolls back; where it doesn't, the operations that ran stay.
- A project without a preflight service loses no other command.
- A change that lets the CLI or a package of Prisma ORM create, fill or connect to a shadow database goes against this record. So does an option for its URL.
- No revisit-if condition is recorded.

## Alternatives considered

- **The CLI creates a shadow database and manages what is in it,** as Prisma 7 and earlier do, to plan a migration and to find drift. It reconstructs what each migration's contract snapshots already record.
- **The CLI runs the preflight itself,** as `migration preflight`. One mode applied the migrations to a shadow database, ran the prechecks, postchecks and sample queries there, and dropped it. The other only ran `EXPLAIN`, for environments that may not create a database. It would find a failing operation before the deploy, but it makes the CLI responsible for a shadow database.

## Related

- [CI Integration § No shadow database](../subsystems/8.%20CI%20Integration.md#no-shadow-database): the whole pipeline.
- [ADR 028 — Migration Structure & Operations](ADR%20028%20-%20Migration%20Structure%20&%20Operations.md): what a migration records.
