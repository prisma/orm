# ADR 364 — The command line never uses a shadow database

**Status:** Accepted
**Domain:** Migration System

## Decision

A *shadow database* is a temporary database in which a tool runs migrations, to learn what state they produce or whether they work. A *preflight* evaluates a migration somewhere other than its target before the deploy.

1. **Neither the Prisma CLI nor Prisma ORM ever creates, manages or talks to a shadow database.** Nothing in them knows that one exists, and no command asks for its URL.
2. **A preflight is offered through an optional capability that comes from your stack, and is never hardwired into the CLI.** A target, an extension package or another general extension mechanism provides the capability ([ADR 207](ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)). It lets the CLI contact a preflight service and hand it the migration. How the service evaluates the migration, and in which database, is its own affair.

The Prisma platform is meant to provide such a service. **Not built yet.**

What works today needs no second database:

```bash
# On the pull request
prisma migration check          # reads only files: hashes, edges, contract snapshots, refs

# A preview, if the pipeline can read the production database
prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_ONLY_URL"

# On merge
prisma db migrate --to production --db "$PRODUCTION_URL"
```

Run the preview only where the pull request's code is trusted, so not on forks, because that code could use the credential ([ADR 349](ADR%20349%20-%20A%20dry%20run%20takes%20exactly%20the%20inputs%20of%20the%20run%20it%20previews.md)).

## Why

### Planning needs no shadow database

A tool whose migrations are SQL scripts needs one, because a script doesn't say what state it produces. The only way to learn it is to run every script somewhere. That costs each user a second database, the right to create one, and the same extensions and version in it as in production.

A Prisma 8 migration does say it. It names its start contract and its destination contract by storage hash, and both contracts are in the repository at `migrations/snapshots/<hash>/contract.json`. So `migration plan` compares two files. `db init` and `db update` write no migration, so they have no history to replay. `db verify` finds drift by comparing the live database with the contract.

### A preflight is still worth having

These files don't show whether the operations do what they promise. Today, only the apply to the target shows that. The runner starts when the database's contract signature matches the start contract. It enforces each operation's prechecks and postchecks, checks the live schema of the application's contract space against the destination contract, and doesn't advance the signature when a check fails. That schema check ignores objects the contract doesn't name, and not every target's runner checks the contract spaces of extensions ([Migration System](../subsystems/7.%20Migration%20System.md)).

Before the apply, two commands find other failures, and neither runs an operation:

- `migration check` proves that the files agree with each other.
- `db migrate --dry-run` refuses most of what the deploy would refuse before its first operation. It doesn't check the server's capabilities. Without access to the database there is no preview ([ADR 349](ADR%20349%20-%20A%20dry%20run%20takes%20exactly%20the%20inputs%20of%20the%20run%20it%20previews.md)).

A preflight service can find some of the failing operations before the deploy. Which ones depends on the database it uses: an empty one doesn't show a check that fails on production's data.

Because the capability comes from the stack, the CLI stays free of everything that has to do with the service and the database behind it.

## Consequences

- `migration plan` and `migration check` work offline.
- Until there is a preflight service, an operation that fails does so at the deploy. Where the database runs DDL in a transaction, the apply rolls back; where it doesn't, the operations that ran stay.
- Every other command works without a preflight service.
- A change that lets the CLI or a package of Prisma ORM create, fill or connect to a shadow database goes against this record. So does a preflight that is hardwired into the CLI.
- No revisit-if condition is recorded.

## Alternatives considered

- **The CLI creates a shadow database and manages what is in it,** as Prisma 7 and earlier do, to plan a migration and to find drift. It reconstructs what each migration's contract snapshots already record.
- **The CLI runs the preflight itself,** as `migration preflight`. One mode applied the migrations to a shadow database, ran the prechecks, postchecks and sample queries there, and dropped it. It would find a failing operation before the deploy, but it makes the CLI responsible for a shadow database. The other mode only ran `EXPLAIN` on queries, for environments that may not create a database. It never ran the migration, so it didn't show whether the migration works.

## Related

- [CI Integration § No shadow database](../subsystems/8.%20CI%20Integration.md#no-shadow-database): the whole pipeline.
- [ADR 028 — Migration Structure & Operations](ADR%20028%20-%20Migration%20Structure%20&%20Operations.md): what a migration records.
