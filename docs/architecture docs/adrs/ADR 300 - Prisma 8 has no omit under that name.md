---
type: ADR
title: "Prisma 8 has no `omit` under that name"
description: "Prisma 8 won't have an option called `omit` that leaves fields out of a result. It is meant to get its own way to do this, under another name. Name the fields you want with `select(...)`."
x-belongs-to: "/design/subjects/queries.md"
x-concerns:
  - "/design/subjects/declined-features.md"
---

# ADR 300 — Prisma 8 has no `omit` under that name

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Queries](../../design/subjects/queries.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-10-22

---

## Decision

Never under that name. Prisma 8 gets its own way to leave fields out of a result. Use instead, until it ships: name the fields you want with `select(...)`.

## Context

The [GA plan](https://github.com/prisma/orm/blob/196fa9e57c53befd65b8f75724aaa660ec480de3/planning/plan.md#never) lists "`omit` under that name" under Never. Will Madden decided it in the planning discussion of 2026-09-28 and 2026-09-29, which the GA plan's decisions record: "Never under that name. Prisma 8 gets its own way to leave fields out." ([Query features: decided](https://github.com/prisma/orm/blob/196fa9e57c53befd65b8f75724aaa660ec480de3/planning/decisions.md#query-features-decided)). The source gives no reason. The plan marked the design of the replacement done on 2026-10-07 ([plan](https://github.com/prisma/orm/blob/196fa9e57c53befd65b8f75724aaa660ec480de3/planning/plan.md?plain=1#L90)).

## Consequences

No revisit-if condition is recorded.
