# Brief: D4 rebase onto main

## Task

Rebase this branch onto `origin/main` with `git rebase --onto origin/main 0deb4904c360a`, resolve the conflicts, and bring the slice to the state the slice spec describes on top of what main now has, such that every gate of dispatches 1 to 3 passes on the rebased branch. The operator instructed this rebase; for this dispatch the rule "no rebase" of the earlier briefs does not apply. The local tag `pre-rebase-field-conditions` marks the head before the rebase.

## What main has that this slice meets

Pull request 31296 (slice 1) was squash-merged as `c65be4d0ca6a5`. Two other merged pull requests change the files of this slice:

- `5449acc8edfc9` (31318, one prepared statement serves an `in` list of any length): `ComparisonMethodFns` and `ComparisonMethods` have a new last type parameter `ListOperand`, fields pass `ListParameterOperand<CodecId>`, and `in` and `notIn` accept a prepared list parameter. It changes `types.ts`, `predicate-comparison.ts`, the README and the prepared-predicates tests.
- `af32d5340aa48` (31299, `updateAll` and `updateAndCount` take a callback): changes `collection.ts`, `types.ts`, `mutation-statements.ts` and `exports/index.ts`.

A first attempt stopped at commit 329139d378721 with five conflict hunks in `types.ts`, all between `ListOperand` and the two type parameters of this slice.

## Decided for the conflicts

- The two type parameters of this slice, `ConditionCodecId` and `FieldNullable`, come after `ListOperand` in `ComparisonMethodFns` and in `ComparisonMethods`. What main published keeps its positions. `ComparisonMethods` used without the two parameters still returns nodes.
- `in` and `notIn` with a prepared list parameter follow the spec's rule for `in` and `notIn` unchanged: the result is nullable when the field is nullable, or the list or its elements are typed nullable. `ListParameterOperand` is typed with neither, so on a field the result is nullable when the field is. One type test and one unit test show it.
- Anything else main added that produces or accepts a condition (for example in the callback of `updateAll`) is listed in the report before it is changed, unless the slice spec already covers it as a callback position that returns `WhereCallbackResult<TContract>` or as a field comparison.

## Scope

**In:** the rebase and its conflict resolutions; `CI=true pnpm install` and `pnpm build` after it; the tests and docs this slice wrote, adjusted to main; `pnpm api:update`; the README and the two instruction files where main's changes make a sentence false or incomplete (for example the list parameter of `in`).

**Out:** any change to what main merged beyond what the conflict requires; `QueryOperationMethod`, `createExtensionMethodFactory`, the `having` builder; operation results, relation conditions; the whole integration suite (a hook refuses it; do not work around it).

## Completed when

- [ ] `git log --oneline origin/main..HEAD` holds this slice's commits only, each signed off, and `git status` is clean.
- [ ] Every gate below passes, or a failure is shown to fail on `origin/main` as well, run in a temporary worktree under `wip/`.
- [ ] The two tests of `test/integration/test/contract-builder.test.ts` that failed on the old base are run and their result reported.
- [ ] The report gives the hand-written size against `origin/main`.

## Rules

As in the brief of dispatch 1, except the rule on rebase. Resolve each conflict in the commit where it occurs; do not squash commits and do not skip one. Add follow-up commits for what main requires beyond conflict resolution, tests before implementation. No `git stash`, no `git reset --hard`, no `--no-verify`. Do not push.

## Validation gates

```bash
CI=true pnpm install
pnpm build
pnpm typecheck
pnpm lint:deps
pnpm --filter @internal/sql-orm-client lint && pnpm --filter @internal/sql-orm-client test --coverage
pnpm --filter @internal/mysql-live-tests typecheck && pnpm --filter @internal/mysql-live-tests lint
pnpm --filter prisma-8-demo test test/declaration-emit.test.ts
pnpm api:update && pnpm api:check
pnpm api:compat --only @prisma/orm-family-sql
pnpm check:upgrade-coverage --mode pr --prev origin/main --head HEAD
pnpm lint:docs && pnpm lint:doc-links && pnpm api:break-reasons
```

Plus the tests of `@prisma/orm-better-auth` with its own script, and, with the integration package's own script and by path: `test/sql-orm-client`, `test/ports`, `test/sql-builder` and `test/contract-builder.test.ts`. If `pnpm api:compat` runs now, add one record to `api-breaks.json` for each break it prints, with a one-line reason; if it still cannot install the last release, say so and add none.

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 120 minutes of wall clock.
- **Heartbeat:** as before, with `d4` in each line (`rebase`, `build`, `fixes`, `gates`, `done`).
- **Halt conditions:** a conflict cannot be resolved without changing what main merged or a decision of the slice spec; main's code produces or accepts a condition in a way the slice spec does not cover; the hand-written diff against `origin/main` passes 880 lines; a call that compiles on `origin/main` and is not named in the spec as a break stops compiling. Stop, leave the rebase finished or aborted (never half done), and report. Do not choose a different design.

## Return shape

1. Each conflict: file, commit, what main had, how it was resolved.
2. Follow-up commits beyond conflict resolution, and why each was needed.
3. The final signatures of `ComparisonMethodFns` and `ComparisonMethods`, verbatim.
4. Each gate with its result; for a failure the output and its result on `origin/main`.
5. Whether `pnpm api:compat` ran, and the records added.
6. Changed lines of `api.txt` that differ from the list of dispatch 3, grouped by export.
7. Anything you stopped on or want the orchestrator to decide.
8. `git log --oneline origin/main..HEAD` and `git diff --shortstat origin/main..HEAD -- . ':(exclude)projects' ':(exclude)**/api.txt' ':(exclude)**/api-breaks.json'`.
