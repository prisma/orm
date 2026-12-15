# Type-check performance

This package measures how much work TypeScript does to check Prisma 8 queries, and fails CI when a query gets more expensive than its budget or when its cost grows with the size of the schema.

## What it measures

- **Schemas.** `src/schema.ts` generates PSL schemas with 10 and 500 models: groups of ten related models (organizations, users, projects, tasks and so on). The check emits them with the workspace CLI into `.generated/`, which is not committed.
- **Cases.** Each file under `cases/` is one query. `cases/client.ts` creates the client and runs one nested create and one insert, and every other case imports it. A case's program therefore contains the client plus one query, and the work TypeScript does once per contract for writes, such as finding the relations that point at each model, counts towards the client, not towards whichever query uses it first.
- **Programs.** Every case is checked as its own program, on each schema and with TypeScript 5.9 and 7. TypeScript 7 runs with `--checkers 1`, because with several checkers it instantiates shared types once per checker.
- **Cost.** A case's cost is the number of type instantiations its program needs on top of the client program for the same schema and compiler. The client case's cost is its own count. The client is expected to grow with the schema, so the scaling rule below does not apply to it; its budget does. Instantiation counts are exact and the same on every run for a given compiler version, so the check needs no tolerance for noise.

## Budgets

`budgets.json` holds an anchor for every case, schema size and compiler: the lowest cost the case has had. It also holds the policy numbers. CI fails when:

- **A case is over budget.** Its budget is its anchor plus `margin` (15%) or `minimumHeadroom` (1,000 instantiations), whichever is larger. A change that adds less than that passes without any record.
- **A query case grows with the schema.** It must cost exactly the same on the 500-model schema as on the 10-model one. `growsWithSchema` lists the cases that still grow: today a create and an insert, because the contract lists generated defaults for all tables in one tuple. These may cost up to `maxGrowthWithSchema` (1.5) times as much on the larger schema, or 1,000 instantiations more if that is larger.
- **The file is out of date.** A case costs less than its anchor, a case has no anchor, an anchor belongs to a deleted case, or a case in `growsWithSchema` no longer grows. Run `pnpm type-perf:update` and commit the file. Failing on these keeps budgets tight: an improvement lowers the anchor as soon as it lands, so no unused headroom builds up for a later change to spend.

`pnpm type-perf:update` lowers anchors, adds anchors for new cases, removes those of deleted cases and removes cases from `growsWithSchema` that no longer grow. It never raises an anchor and never adds a case to the list. Only a person does that, by editing the file. A Claude Code hook (`.claude/scripts/protect-type-perf-budgets.mjs`) stops agents from editing it.

## Commands

Run these from the repository root after `pnpm build`:

- `pnpm type-perf` checks every program against `budgets.json`, prints a report and exits with an error when something fails. In CI the report also goes to the job summary.
- `pnpm type-perf:update` measures every program and updates `budgets.json` as described above.
- `pnpm type-perf:explain <case> [--models 10|500] [--min-ms N] [--top N]` measures one case, then traces it with TypeScript 5.9 and prints where the check of that case spends its time: the type relations and variance computations that took longest, and the tree of checks above a time threshold. The trace records relations, not instantiations. When a case is expensive but the trace shows no large relation, copy the case under `cases/`, cut it down and run `explain` on the copies, whose first lines give each copy's cost, until the expensive part is found. Then remove the copies.

## When a case goes over budget

1. Run `pnpm type-perf:explain <case> --models <size>` to find the types that cost the most.
2. Run `git log -p -- test/type-perf/budgets.json` to find the commit that set the anchor. To find the changes that raised the cost since then, check out commits after it, run `pnpm build` and `pnpm type-perf:explain` on the case. Fix the largest contributor, even when it is an earlier change, in its own pull request if that is cleaner.
3. If no fix brings the case under its budget, stop and ask a person to raise its anchor in `budgets.json`.

## Adding a case

Add a file under `cases/` that imports `orm`, `sql` or both from `cases/client.ts` and exports one function with the query. Run `pnpm type-perf:update`, which anchors it at its current cost. A new public query API should come with a case.
