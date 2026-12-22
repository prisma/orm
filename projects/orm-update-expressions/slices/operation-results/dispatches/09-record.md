# Brief: D9 the record of the widened slice

## Task

Make the ORM client's README, the pending upgrade instructions of this slice and the doc comments in the changed source true of the code on this branch, described as a change from `8.0.0-rc.29`, such that every sample in them type-checks on the branch and `pnpm check:upgrade-coverage --mode pr --prev origin/main --head HEAD` passes.

Dispatches 6 to 8 and the rebase are accepted (review round "Dispatch 8, round 3 and the rebase", SATISFIED). No source changes except doc comments that are false.

## What changed since the plan entry was written

- `8.0.0-rc.29` was released and contains slice 2. Its fragment `field-conditions` is archived under `upgrade-instructions/releases/8.0.0-rc.28-to-8.0.0-rc.29/` and is not edited. Only `upgrade-instructions/pending/typed-operation-results/{app,extension}/` belongs to this slice.
- In rc.29 a field comparison (`p.views.gt(10)`, `p.title.isNull()`), a condition from `fns` in an ORM callback and a predicate operation... check each against the `v8.0.0-rc.29` tag (`git show v8.0.0-rc.29:<path>`), do not take this list on trust: a field comparison and a `fns` condition are expressions of the boolean codec without methods; a predicate operation called on a field is a syntax-tree node; a value operation called on a field is an object with comparison methods only.
- On this branch each of those is a `CodecField`: the Boolean field for the first three, the field of the return codec for the last. The exported `and`, `or` and `not` are unchanged and return an expression without methods (operator, 2026-12-22).

## What to read first

- The slice spec: "Every condition is a Boolean field", "What stops compiling", "Published API changes", the done conditions.
- The two pending files as they are, `packages/3-extensions/sql-orm-client/README.md`, and `wip/pr-operation-results-body.md`.
- The skills `record-upgrade-instructions` and `doc-review`.

## Scope

**In:**

- `upgrade-instructions/pending/typed-operation-results/{app,extension}/instructions.md`, rewritten against rc.29. They name every kind of code that compiles on rc.29 and stops compiling on this branch, with the rewrite for each, and nothing that was never released. Establish the kinds by trying them, not from the spec's list alone: the spec's four kinds were written against rc.28. Candidates: `.not()` or another node method on a predicate result; a predicate result or a comparison on a value result annotated or passed as `AnyExpression`; an inferred variable or array that now has a different element type; a hand-written `ComparisonMethods<...>` annotation gets no entry (operator, 2026-12-08). For a field comparison and a `fns` condition, find out whether anything that compiles on rc.29 stops compiling (an annotation as `Expression<{...}>` should still compile); if nothing does, say what they gain and that no rewrite is needed.
- The instructions say that the exported `not`, `and` and `or` return an expression without methods, so `not(x).isNull()` is not available, and that `fns.and` and `fns.or` return Boolean fields.
- README of the ORM client: the sentences on what an operation, a comparison and `fns` return, `fns.raw` with the boolean codec, and the exported three. A Boolean field on Postgres has no `asc()`/`desc()`.
- Doc comments in `packages/3-extensions/sql-orm-client/src` and `relational-core/src/functions.ts` that this branch made false. No new comment.
- Every code sample in the changed documents is compiled on the branch (a scratch file under `wip/` or an existing type test; say which) and removed from the tree afterwards if it was a scratch file.
- Both documents go through the `doc-review` skill before you report.
- `pnpm api:update` if a doc comment changed an API list; `pnpm api:check`.

**Out:**

- Any source or test change other than doc comments. A gap found in the code is reported, not patched.
- `upgrade-instructions/releases/`, `api-breaks.json` (records come from the pull request's `API compatibility` job after the push), `projects/`, the pull request description.

## Stop and report

- Something that compiles on rc.29 stops compiling on this branch and is not one of the candidate kinds above.
- A sample cannot be made to type-check as the spec describes it.

## Completed when

- [ ] `pnpm check:upgrade-coverage --mode pr --prev origin/main --head HEAD` passes; output in `wip/d9-coverage.log`.
- [ ] `pnpm --filter @internal/sql-orm-client lint` and `typecheck` pass, `pnpm api:check` passes, `pnpm lint:skills` or the docs lint the repository runs on these files passes.
- [ ] The report lists: each kind of break with the rc.29 code that showed it; every changed export for the pull request's `## API changes` section, relative to rc.29; every statement in `wip/pr-operation-results-body.md` that is no longer true; the findings of `doc-review` and what you did with each; `git diff --shortstat origin/main...HEAD -- . ':!projects' ':!**/api.txt' ':!**/api-breaks.json'`.

## Standing rules

As before. Do not push. The orchestrator does not run git in this worktree while you work.
