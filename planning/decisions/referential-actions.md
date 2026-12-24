---
type: Decision
title: "Referential actions are accepted, never carried out"
description: "How the Prisma 6 reader treats onDelete and onUpdate, and why Prisma 8 never acts on them."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T09:48:42Z" }
---

# Referential actions are accepted, never carried out

A Prisma 6 schema on MongoDB can say `onDelete: Cascade`. The Prisma 6 client carried that out. MongoDB has no foreign keys and knows nothing about it.

## Decision

- Prisma 8 never carries out a referential action on MongoDB.
- The Prisma 6 reader accepts a schema that has `onDelete` or `onUpdate`, `NoAction` included, and stores nothing about them in the contract. Relations from a model to itself, on which Prisma 6 requires `NoAction`, can therefore be read.
- `contract emit` prints one warning that lists the relations affected, including those with nothing written, where Prisma 6 applies `Restrict` or `SetNull`.
- The Prisma 7 reader follows the same rule for `relationMode = "prisma"` (TML-4404).

## Why

- Prisma 8 doesn't imitate foreign keys in the client (ADR 301).
- A reader describes the database the old version built (ADR 252), and that database holds no action. The contract stays true because it says nothing.
- Refusing would make users change the old application while it still runs, and would protect nobody: removing the written action only swaps it for another that Prisma 8 won't carry out either.
- It is common: 66 of 180 public Prisma schemas for MongoDB write one of these arguments.

## What it costs

When a team moves a delete to Prisma 8, related documents stay behind unless its code removes them. The warning and the upgrade guide are the only protection. A transaction keeps the two writes together, but doesn't replace the action: a post that another client adds at the same moment is still left behind (run on 7.0 to 9.0). It is prevented only if adding a post also changes its author.

## Who decided

We agreed with Will on 2026-12-24 that Prisma 8 never carries actions out, that the contract holds only what we honour, and that the reader's purpose settles the rest. The warning is the coordinator's and that session's addition, and he hasn't commented on it.

## Rejected

- **Record the action in the contract without acting on it.** It puts a promise in the contract that nothing keeps.
- **Refuse the schema.** See [the earlier decision](referential-actions-refused.md).
