---
type: ADR
title: "Prisma 8 has no `relationMode = \"prisma\"`"
description: "Prisma 8 never imitates foreign keys in the client, as Prisma 7 does with `relationMode = \"prisma\"`. Use foreign keys in the database instead. A Prisma 7 schema with this setting can still be a contract source."
x-belongs-to: "/design/subjects/data-contract.md"
x-concerns:
  - "/design/subjects/declined-features.md"
---

# ADR 301 — Prisma 8 has no `relationMode = "prisma"`

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Data contract](../../design/subjects/data-contract.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-10-22

---

## Decision

Never. Prisma 8 does not imitate foreign keys in the client. Use instead: foreign keys in the database.

## Context

With `relationMode = "prisma"`, Prisma 7 imitates foreign keys in the client. The [GA plan](https://github.com/prisma/orm/blob/196fa9e57c53befd65b8f75724aaa660ec480de3/planning/plan.md#never) lists "`relationMode = "prisma"`" under Never. Will Madden decided it in the planning discussion of 2026-09-28 and 2026-09-29, which the GA plan's decisions record: "Never. Prisma 8 will not imitate foreign keys in the client. The upgrade guide tells those users to add foreign keys" ([Upgrade path](https://github.com/prisma/orm/blob/196fa9e57c53befd65b8f75724aaa660ec480de3/planning/decisions.md#upgrade-path-what-prisma-8-must-describe)). The source gives no reason.

## Consequences

A Prisma 7 schema with `relationMode = "prisma"` can still be Prisma 8's contract source ([ADR 252](<./ADR 252 - An earlier Prisma version's schema is a contract source.md>)). Such a source describes the database, and this database has relations between its rows but no foreign keys, so the contract has the relations and no foreign keys. That lets a team run Prisma 8 beside Prisma 7 without changing its database. It does not make Prisma 8 imitate foreign keys: deleting a row through Prisma 8 leaves the rows that point at it, whatever `onDelete` says, and `contract emit` warns about it.

Adding foreign keys is the advice for these teams, not a condition for starting. A team needs foreign keys before it stops reading its Prisma 7 schema, unless it moves to a TypeScript contract, because a relation in Prisma 8 PSL always has a foreign key.

No revisit-if condition is recorded.
