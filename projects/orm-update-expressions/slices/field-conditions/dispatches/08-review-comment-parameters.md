# Brief: D8 what `Parameters<typeof and>[number]` is, and the upgrade bullet that states it

## Why

A review comment on pull request 31353 says the bullet at line 66 of both instruction files is false: that `Parameters<typeof and>[number]` and `Parameters<typeof or>[number]` are `Condition<Contract<SqlStorage>>`, not `unknown`, because `Parameters` reads the last signature and TypeScript replaces its type parameter with the constraint `readonly AnyCondition[]`. The reviewer's record of dispatch 6 (`code-review.md`, part 6) says a probe gave `unknown`. The two disagree. This dispatch finds out which is true and makes the documents say it.

## Task

1. Establish by a probe what the two types are on the current head, for a consumer of the published package: import `and` and `or` from `@prisma/orm-family-sql/orm-client` (built declarations, after `pnpm build`) in one probe, and from the source of `sql-orm-client` in a second. Use assertions that cannot pass for a wrong answer: `expectTypeOf<...>().toEqualTypeOf<unknown>()` and `.toEqualTypeOf<Condition<Contract<SqlStorage>>>()` in separate cases, and report which compile and which do not, with the compiler output. Establish the same two types on `origin/main` (a temporary worktree under `wip/`), so the report says whether the type changed in this pull request.
2. Then one of these, decided by the result:
   - **`unknown` in both probes:** no document changes. Report only.
   - **A condition type:** the bullet is false. If on this head `Parameters<typeof and>[number]` accepts every value it accepted on `origin/main`, a user has nothing to change: remove the bullet and the detection pattern `'\bParameters<typeof (?:and|or)>'` from both instruction files. If it accepts fewer values, replace the bullet with one sentence that states the true type and what stops compiling, and keep the pattern.
   - **The two probes disagree with each other:** stop and report; change nothing.
3. Keep one committed type test of the fact the documents end up stating about `Parameters<typeof and>` (in `test/filters.types.test-d.ts`), only if the documents still state one after step 2. Remove the probe files otherwise.

## Scope

**In:** the two instruction files (kept byte-identical), at most one type test, and any sentence in `packages/3-extensions/sql-orm-client/README.md` that states the same fact.

**Out:** `filters.ts`, `orm-better-auth` (its `Condition` stays as the operator chose), `api.txt`, `api-breaks.json`, `spec.md`, `plan.md`, the pull request body and GitHub (no reply, no resolve; the orchestrator handles the body).

## Completed when

- [ ] The report shows the probe source and the compiler output for head (built and source) and for `origin/main`.
- [ ] The instruction files state nothing about `Parameters<typeof and>` that the probe contradicts, and are byte-identical (`cmp`).
- [ ] `pnpm check:upgrade-coverage --mode pr --prev origin/main --head HEAD`, `pnpm lint:docs`, `pnpm lint:doc-links` pass; if a test was added, `pnpm --filter @internal/sql-orm-client test` and `lint` pass.

## Rules

As in the brief of dispatch 1. Commits signed off (`git commit -s`, hook can take over two minutes). No push, no rebase, no merge, no `git stash`. No code comments.

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 40 minutes of wall clock.
- **Heartbeat:** as before, with `d8` in each line.
- **Halt conditions:** the probes disagree with each other; the fix needs a change outside the scope above. Stop and report.

## Return shape

1. The probe files and the compiler output, per case.
2. The type on head and on `origin/main`, in one line each.
3. What was changed, with the commit hashes, or "nothing".
4. Gates with results.
5. `git diff --shortstat origin/main...HEAD -- . ':(exclude)projects' ':(exclude)**/api.txt' ':(exclude)**/api-breaks.json'`.
