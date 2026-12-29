# ADR 365 — A preflight comes from the user's stack, not from the CLI

**Status:** Accepted. Nothing of it is built yet.

## Decision

The CLI contains no preflight of its own and no client for a particular preflight service. A preflight evaluates a migration before the deploy, to find out whether it would fail. It is an optional capability, which the target, an extension package or another general extension mechanism can provide.

The CLI asks the configured stack whether it has the capability. If so, the CLI hands over the migration and shows the result. If not, it says so.

This differs from `db migrate --dry-run`, which is part of Prisma ORM: a dry run shows what the deploy will do, but runs no operation.

## Why

To evaluate a migration properly, something has to run it, and that takes a database that somebody creates, fills and removes. That is the work of a service, and Prisma ORM manages no such database ([ADR 364](ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)).

We expect the Prisma platform to offer such a service. But Prisma ORM also runs on databases outside the platform. If the CLI knew one service, every user would carry it, and each further one would need a change to the CLI. As a capability, all of them are reached in the same way.

## Consequences

- To add a preflight, write a provider. The first one also has to define the capability's interface, which doesn't exist yet.
- [ADR 207](ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md) is the pattern to follow.
- How a service evaluates a migration, and in what database, is up to the service.
- No condition for reopening this decision is recorded.

## Alternatives considered

**Build the platform's service into the CLI.** It is less work for the first service, and the wrong place for every other one.
