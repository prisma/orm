---
type: ADR
title: "The CLI and Prisma ORM provide no preflight service"
description: "A service that evaluates a migration before the deploy, to find out whether it would fail, comes from the user's stack: a target or an extension provides it as an optional capability. Prisma ORM hands the migration to it and shows the result. The Prisma platform is expected to offer one, with the same access as everybody else."
x-presents: [POS-43763, POS-26841]
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/declined-features.md"
  - "/design/subjects/extensions.md"
---

# ADR 365 — The CLI and Prisma ORM provide no preflight service

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted

## Decision

Neither the CLI nor Prisma ORM provides a preflight service.[^POS-43763] A preflight service evaluates a migration before it is deployed, to find out whether it would fail. It comes from the user's stack: a target, an extension package or another general extension mechanism provides it, as an optional capability ([ADR 207](ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)).

[^POS-43763]: **POS-43763.** Neither the command line nor Prisma ORM may provide a preflight service, which evaluates before a deploy whether an operation of a migration would fail. *Applies to:* Every target. A target or an extension may provide such a service as an optional capability, and Prisma ORM then hands the migration to it and shows the result. `db migrate --dry-run` is no preflight service: of the possible failures, it shows only what the run would refuse before its first operation, and not a capability that the server lacks.

If the stack has this capability, Prisma ORM hands the migration to the service and shows the result.[^POS-26841] If not, it says so.[^POS-12984]

[^POS-26841]: **POS-26841.** A preflight service, which evaluates before a deploy whether a migration would fail, must come from a target, an extension or another general way to extend Prisma ORM, as an optional capability through which Prisma ORM hands it the migration and shows its result. *Applies to:* Every preflight service, also the one of the Prisma platform, which gets no more access than any other extension. Prisma ORM has none itself.
[^POS-12984]: **POS-12984.** If the user's stack has no preflight service, Prisma ORM must say so when a preflight is asked for. *Applies to:* Every target.

## Why

This follows from two of our [values](../../design/00-purpose/vision.md#values): what can be built as an extension isn't built into the core, and Prisma's hosted products get the same access as every other extension, and no more. The Prisma platform is expected to offer a preflight service, and will use this capability like everybody else.[^POS-26841]

A preflight service also needs a database to try the migration in, and Prisma ORM doesn't create or manage one[^POS-46342] ([ADR 364](ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)).

[^POS-46342]: **POS-46342.** No part of Prisma ORM may create, manage or connect to a shadow database, a temporary second database in which migrations are tried out. *Applies to:* Every command, and the planning, checking and running of migrations on every target. A service that tries out migrations before a deploy, which an extension or the support for a database may provide, decides itself in which database it does so. Users may also run `db migrate` against a copy of a database that they have made themselves.

## Consequences

- To offer a preflight service, write an extension that provides the capability. The first one also defines the capability's interface.
- How the service evaluates the migration, and in which database, is up to the service.
- `db migrate --dry-run` is no preflight service: it previews a deploy, and runs no operation.[^POS-43763]
- No condition for reopening this decision is recorded.

## Alternatives considered

**Build the Prisma platform's preflight service into the CLI or Prisma ORM.** It is less work for this one service. But every user would carry it, and any other service would need a change to Prisma ORM.
