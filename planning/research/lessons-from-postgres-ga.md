---
type: Research
title: "Lessons from the PostgreSQL GA"
description: "What the coordinator of the PostgreSQL GA would keep and change."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T06:50:00Z" }
---

# What the PostgreSQL GA coordinator told us (2026-12-24)

Source: its answer to our questions. "Inference" marks the coordinator's own reading, not something we agreed with Will.

## Bar it in effect applied to PostgreSQL (inference; no checklist was ever written)

- Public API minimized, then checked in CI against the last release.
- Stored files and database records readable by later releases, with saved samples in CI.
- Room to add error codes, operations and members later without breaking user code.
- Upgrade check from an earlier release passes on a real database.
- Every urgent and high upgrade issue closed (agreed with Will).
- No known defect that loses data, or whose fix would break users later.
- Type-checking time and runtime speed measured.
- Docs with no workarounds for our own defects; quickstart runs nightly.

## Must or Later

Must if doing it after GA would break users, or if we chose it. Work that only adds something is Later.

## Do differently (inference)

- Write the bar for the database first.
- Start with an audit of every public API, type and stored format: would fixing this later break users?
- Audit whole features such as polymorphism, not only missing ones.
- Build real applications early, including one upgraded from Prisma 6.
- Start the rollout checklist with the plan.
- Do not promise a public date before the bar is agreed.

## MongoDB facts to carry

- orm-mongo, orm-family-mongo and orm-target-mongo must reach GA together, and a raise to GA cannot be undone within Prisma 8.
- Referential actions were put after PostgreSQL GA; reopen the question for MongoDB, do not inherit it.
- Json fields will store what JSON.stringify would (agreed with Will 2026-12-21).
- Cancelled transaction tickets TML-3757 to TML-3760: find out why. Test what a caught error inside a transaction does.
- Scope and dates are discussed with Will; never drop or postpone an item alone.

## Tracking

Linear holds projects, order, owners and state. A short Markdown document holds the bar, decisions with reasons and the rollout checklist, with no state in it. Merging a pull request closes the ticket in its title even when work remains.
