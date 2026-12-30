---
type: ADR
title: "Prisma 8 does not fully manage native Postgres enums"
description: "On PostgreSQL, an `enum` in the contract is stored in a column with a `CHECK` constraint, and not as a native enum type. Native enum types are supported, too. `migration plan` only appends new values to one that Prisma manages, and never changes one that something else manages, such as Supabase's. Use an `enum` in the contract instead, or write the migration by hand to rename, remove or reorder the values of a native enum."
x-belongs-to: "/design/subjects/types-and-values.md"
x-concerns:
  - "/design/subjects/migrations.md"
  - "/design/subjects/declined-features.md"
---

# ADR 286 — Prisma 8 does not fully manage native Postgres enums

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Types and values](../../design/subjects/types-and-values.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-10-22

---

## Decision

An `enum` declared in the contract is stored in a column with a `CHECK` constraint, not a native enum type. Prisma 8 supports native enums. For one that Prisma manages, `migration plan` only appends new values. One that something else manages, such as Supabase's, has the control policy `external` or `observed`, and `migration plan` never changes it ([ADR 224](<./ADR 224 - Control Policy — framework-locked vocabulary and family-owned dispatch.md>)). Use instead: declare an `enum` in the contract and let Prisma 8 store it with a `CHECK` constraint. For a native enum you rename, remove or reorder values in, write that migration by hand.

## Context

[Why Prisma 8 only supports externally-managed native Postgres enums](../../reference/postgres-native-enums.md) explains the limit: appending a value is the one change Postgres allows without rewriting the table; removing or reordering a value needs a new type and a full-table rewrite; and a value added in a transaction cannot be used in the same transaction, which breaks the atomic migrations Prisma 8 relies on.

## Consequences

Migrations stay atomic. No revisit-if condition is recorded.
