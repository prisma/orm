# Code review — field-conditions

Maintained by the reviewer. The orchestrator writes only "Subagent IDs" and "Orchestrator notes". This file is kept in the slice folder, not in `projects/orm-update-expressions/reviews/`, because other sessions work on other slices of the project at the same time.

## Scoreboard

Slice-specific done conditions of [`spec.md`](./spec.md), one row each.

| # | Condition | Status | Evidence |
|---|---|---|---|
| 1 | Type tests of the nullability table; codec id and `where` rejection on three contracts | open | |
| 2 | Type tests of `Condition<Contract>` acceptance and of `and`, `or`, `not` | open | |
| 3 | Unit tests of the run-time `returnType` | open | |
| 4 | `@prisma/orm-better-auth` and `examples/prisma-8-demo` compile unchanged | open | |
| 5 | Whole integration suite run locally | open | |
| 6 | `pnpm api:check` and upgrade coverage pass | open | |
| 7 | Diff under 1,000 hand-written lines | open | |

## Subagent IDs

- Implementer: not started
- Reviewer: not started

## Orchestrator notes

- 2026-12-02: the operator approved the published shapes of the spec (`ComparisonMethods` with two optional type parameters, the typed and node signatures of `and`, `or`, `not`, `Condition<TContract>` and `WhereCallbackResult<TContract>`), chose `Condition<Contract>` over a lenient `where`, excluded `api-breaks.json` from the 1,000-line limit, and left `having` comparisons as nodes.

## Findings log

None yet.

## Round notes

None yet.
