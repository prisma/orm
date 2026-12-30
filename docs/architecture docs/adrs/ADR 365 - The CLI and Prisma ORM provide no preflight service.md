---
type: ADR
title: "The CLI and Prisma ORM provide no preflight service"
description: "A service that evaluates a migration before the deploy, to find out whether it would fail, comes from the user's stack: a target or an extension provides it as an optional capability. Prisma ORM hands the migration to it and shows the result. The Prisma platform is expected to offer one, with the same access as everybody else."
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/declined-features.md"
  - "/design/subjects/extensions.md"
---

# ADR 365 — The CLI and Prisma ORM provide no preflight service

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted

## Decision

Neither the CLI nor Prisma ORM provides a preflight service. A preflight service evaluates a migration before it is deployed, to find out whether it would fail. It comes from the user's stack: a target, an extension package or another general extension mechanism provides it, as an optional capability ([ADR 207](ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)).

If the stack has this capability, Prisma ORM hands the migration to the service and shows the result. If not, it says so.

## Why

This follows from two of our [values](../../design/00-purpose/vision.md#values): what can be built as an extension isn't built into the core, and Prisma's hosted products get the same access as every other extension, and no more. The Prisma platform is expected to offer a preflight service, and will use this capability like everybody else.

A preflight service also needs a database to try the migration in, and Prisma ORM doesn't create or manage one ([ADR 364](ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)).

## Consequences

- To offer a preflight service, write an extension that provides the capability. The first one also defines the capability's interface.
- How the service evaluates the migration, and in which database, is up to the service.
- `db migrate --dry-run` is no preflight service: it previews a deploy, and runs no operation.
- No condition for reopening this decision is recorded.

## Alternatives considered

**Build the Prisma platform's preflight service into the CLI or Prisma ORM.** It is less work for this one service. But every user would carry it, and any other service would need a change to Prisma ORM.
