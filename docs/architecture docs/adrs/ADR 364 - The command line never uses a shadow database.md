# ADR 364 — The command line never uses a shadow database

**Status:** Accepted
**Domain:** Migration System

## Decision

A *shadow database* is a temporary database in which a tool runs migrations, to learn what state they produce or whether they work. A *preflight* evaluates a migration somewhere other than its target before the deploy.

1. **Neither the Prisma CLI nor Prisma ORM ever creates, manages or talks to a shadow database.** Nothing in them knows that one exists, and no command asks for its URL.
2. **A preflight is the work of a service, and the CLI only hands it the migration.** The Prisma platform is meant to provide such a service, and users reach it through the CLI. A target, an extension package or another general extension mechanism gives the CLI the capability to contact the service and deliver a migration to it. A *capability* here is an optional interface that the CLI looks for ([ADR 207](ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)), not a feature of the database. How the service evaluates the migration, and in which database, is its own affair.

**Not built yet:** the service, the capability and a command that uses it. An extension package can't provide any capability to the CLI today. **Not decided yet:** what exactly the CLI delivers.

What works today needs no second database:

```bash
# On the pull request
prisma migration check          # reads only files: hashes, edges, contract snapshots, refs

# A preview, if the pipeline can read the production database
prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_ONLY_URL"

# On merge
prisma db migrate --to production --db "$PRODUCTION_URL"
```

Don't run the preview on pull requests from forks, because their code could use the credential.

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

### How the two fit together

The CLI needs to know only how to reach a service, so it stays free of everything that has to do with the database behind it.

It already finds capabilities in this way. The module `control-capabilities` declares an interface for each one, such as `OperationPreviewCapable`, and the CLI asks the configured family or target whether it has it. For an extension package to provide the preflight capability, the CLI has to ask extension packages too.

The repository holds a migration's operations and both contracts. Whether the service needs more, such as custom operations or what extension packs declare, is open; [ADR 041](ADR%20041%20-%20Custom%20operation%20loading%20via%20local%20packages%20%2B%20preflight%20bundles.md) and [ADR 118](ADR%20118%20-%20Bundle%20inclusion%20policy%20for%20packs.md) describe a bundle for it that isn't built.

## Consequences

- `migration plan` and `migration check` work offline.
- Until there is a preflight service, an operation that fails does so at the deploy. Where the database runs DDL in a transaction, the apply rolls back; where it doesn't, the operations that ran stay.
- Every other command works without a preflight service.
- A change that lets the CLI or a package of Prisma ORM create, fill or connect to a shadow database goes against this record.
- No revisit-if condition is recorded.

## Alternatives considered

- **The CLI creates a shadow database and manages what is in it,** as Prisma 7 and earlier do, to plan a migration and to find drift. It reconstructs what each migration's contract snapshots already record.
- **The CLI runs the preflight itself,** as `migration preflight`. One mode applied the migrations to a shadow database, ran the prechecks, postchecks and sample queries there, and dropped it. It would find a failing operation before the deploy, but it makes the CLI responsible for a shadow database. The other mode only ran `EXPLAIN` on queries, for environments that may not create a database. It never ran the migration, so it didn't show whether the migration works.

## Related

- [CI Integration § No shadow database](../subsystems/8.%20CI%20Integration.md#no-shadow-database): the whole pipeline.
- [ADR 028 — Migration Structure & Operations](ADR%20028%20-%20Migration%20Structure%20&%20Operations.md): what a migration records.
