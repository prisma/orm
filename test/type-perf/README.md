# Type-check performance

This package measures how much work TypeScript does to check Prisma 8 queries, and fails CI when a query gets more expensive than its budget or when its cost grows with the size of the schema.

## What it measures

- **Schemas.** `src/schema.ts` generates PSL schemas with 10 and 500 models: groups of ten related models (organizations, users, projects, tasks and so on). The check emits them with the workspace CLI into `.generated/`, which is not committed.
- **Cases.** Each file under `cases/` is one query. `cases/client.ts` creates the client and runs one nested create and one insert, and every other case imports it. A case's program therefore contains the client plus one query, and the work TypeScript does once per contract for writes, such as finding the relations that point at each model, counts towards the client, not towards whichever query uses it first.
- **Programs.** Every case is checked as its own program, on each schema and with TypeScript 5.9 and 7. TypeScript 7 runs with `--checkers 1`, because with several checkers it instantiates shared types once per checker.
- **Cost.** A case's cost is the number of type instantiations its program needs on top of the client program for the same schema and compiler. The client case's cost is its own count. The client is expected to grow with the schema, so the scaling rule below does not apply to it; its budget does. Instantiation counts are exact and the same on every run for a given compiler version, so the check needs no tolerance for noise.

## The files

- **`counts.json`** holds the exact instantiation and type counts of every program, and the compiler versions they were measured with. CI fails when any count differs. Run `pnpm type-perf:update` and commit the file. Its history then records which change moved each count.
- **`budgets.json`** holds an anchor for every case, schema size and compiler, and the policy numbers:
  - `margin` and `minimumHeadroom`: a case's budget is its anchor plus 15% or 1,000 instantiations, whichever is larger.
  - A query case must cost exactly the same on the 500-model schema as on the 10-model one.
  - `growsWithSchema` lists the cases that still grow with the schema: today a create and an insert, because the contract lists generated defaults for all tables in one tuple. These cases may cost up to `maxGrowthWithSchema` (1.5) times as much on the larger schema, or 1,000 instantiations more if that is larger.

  `pnpm type-perf:update` lowers an anchor when a case gets cheaper, adds anchors for new cases and removes those of deleted cases. It never raises an anchor. It removes a case from `growsWithSchema` once the case costs the same on both schemas, and never adds one. Only a person raises an anchor or adds a case to the list, by editing the file. A Claude Code hook (`.claude/scripts/protect-type-perf-budgets.mjs`) stops agents from editing it.

## Commands

Run these from the repository root after `pnpm build`:

- `pnpm type-perf` checks every program against `counts.json` and `budgets.json`, prints a report and exits with an error when something fails. In CI the report also goes to the job summary.
- `pnpm type-perf:update` measures every program, writes `counts.json` and lowers anchors in `budgets.json`.
- `pnpm type-perf:explain <case> [--models 10|500] [--min-ms N] [--top N]` measures one case, then traces it with TypeScript 5.9 and prints where the check of that case spends its time: the type relations and variance computations that took longest, and the tree of checks above a time threshold. The trace records relations, not instantiations. When a case is expensive but the trace shows no large relation, copy the case under `cases/`, cut it down and run `explain` on the copies, whose first lines give each copy's cost, until the expensive part is found. Then remove the copies.

## When a case goes over budget

1. Run `pnpm type-perf:explain <case> --models <size>` to find the types that cost the most.
2. Run `git log -p -- test/type-perf/counts.json` to see which changes raised the case since its anchor was set. Fix the largest contributor, even when it is an earlier change, in its own pull request if that is cleaner.
3. If no fix brings the case under its budget, stop and ask a person to raise its anchor in `budgets.json`.

## Adding a case

Add a file under `cases/` that imports `orm`, `sql` or both from `cases/client.ts` and exports one function with the query. Run `pnpm type-perf:update`, which records its counts and anchors it at its current cost. A new public query API should come with a case.
