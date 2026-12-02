# Code review — slice `nested-update-callback`

Maintained by the reviewer. The orchestrator writes only "Subagent IDs" and "Orchestrator notes".

## Subagent IDs

- Implementer: one agent, started for dispatch 1 and resumed for every later round. Its ID is held by the orchestrator session.
- Reviewer: one agent, started for the review of dispatch 1 and resumed for every later round. Its ID is held by the orchestrator session.

## Scoreboard

| Done condition (slice spec) | State |
|---|---|
| Nested `updateAll` and `update` with a callback run on Postgres, SQLite, MySQL and MariaDB with one `UPDATE` | open (dispatch 2). The reviewer's probes ran every shape on PGlite and SQLite in round 1; see the round note. |
| Negative type test for each listed rejection | met (dispatch 1, round 1). Each of the seven listed rejections has a test, and each test goes red when its check is removed in a scratch copy. Two further compile errors the spec's edge-case table names have no test: R1-1. |
| Type test: the callback after `variant(v)` receives the variant's fields with and without `where` | met (dispatch 1, round 1). |
| Unit tests for the three relation shapes and the parent-link refusal | met (dispatch 1, round 1). |
| No existing type test changes | met (dispatch 1, round 1). The diff adds two test files and changes no other test file. |
| `pnpm test:integration` and the MySQL live tests pass on the final commit | open |
| "API changes" text | open (dispatch 3) |
| At most 1,000 changed hand-written lines against `7203ec41c55a4` | on track: 491 after dispatch 1 (472 added, 19 removed; `projects/` left out). |

## Findings log

| ID | Severity | Where | What is wrong | Evidence | Change wanted | State |
|---|---|---|---|---|---|---|
| R1-1 | should-fix | `test/relation-mutation-update-callback.test-d.ts` | Dispatch 1's outcome asks for a type test for every row of "Pre-investigated edge cases" that names a compile result. Two rows that name a compile error have no test: "A relation callback inside the returned object" and "A field a variant keeps in the base table, copied to a non-null field of the base model". | A probe compiled `posts.updateAll(() => ({ comments: (c: unknown) => c }))` and `tasks.variant('bug').updateAll((t) => ({ title: t.severity }))` (also `task.variant('bug').update(…)` on `TaskComment.task`) against HEAD: each is `TS2345`, so the behaviour is right and only the tests are missing. | Add one `@ts-expect-error` test for each of the two calls in the "refuses" block. | open |
| R1-2 | low | `test/relation-mutation-update-callback.test.ts`, row "update of one row of a one-to-many relation" | The mock answers the lookup `"posts"."id" = $1` with params `[2, 1]` by returning the row `{ id: 3 }`. A database cannot return that row for that filter, so the expected `UPDATE` holds `"posts"."id" = $2 AND "posts"."id" = $3` with `2` and `3`, a statement that matches no row (F33). The other rows' mock answers are consistent with their filters. | Lines 64–75 of the test, together with `setNextResults` at line 33–36. On PGlite the same call with `where({ id: 11 })` sends `… "posts"."id" = $2 AND "posts"."id" = $3 …` with `11, 11`. | Filter on the id the mock returns (`posts.where({ id: 3 })`), and update the expected params. | open |
| R1-3 | low | `src/types.ts`, `RelationUpdateCallback` | The type is exported but used only inside `types.ts`. Slice 4's counterpart, `UpdateCallback` in `collection.ts`, is not exported. | `grep -rn RelationUpdateCallback src test` finds only the declaration and the two signatures in `types.ts`. | Remove `export`. | open |
| R1-4 | low | `test/relation-mutation-update-callback.test-d.ts`, test "updateAll on a one-to-many relation takes a plain value, a column of the same codec and raw SQL with the field codec" | The callback returns a plain value and `fns.raw`; it sets no field from a column, so the test's name says more than the test checks. | Lines 36–43. | Add a column copy of the same codec to the returned object (for example `id: post.views`), or drop "a column of the same codec" from the name. | open |

## Round notes

### Round 1 (dispatch 1, commit `26912e6ac02ad`)

Read the slice spec, the plan, the spike, project decisions 2, 4, 8 and 10, F13, F25, F28, F33, F34, F49 and `drive/code/README.md`, and the diff against `7203ec41c55a4`.

**Design.** The implementation follows "Chosen design": one signature each for `update` and `updateAll` with the `Values` parameter, the parent-link intersection on the callback's result, `WithoutParentLink` that adds nothing when there is no parent link field, `updateAll` and `update` declared on `VariantRelationMutator` with the variant value, the descriptor guard accepting a function for `update`, and one resolver (`updateDataOf`) called from `addLinkedRowWrite` and `addFilteredWrite`, built the way `Collection.#updateData` is. `RelationMutationUpdateAllData` changes only when `ParentLinkFields` is `never`. Nothing new is exported from the package's `exports/index.ts`. No other reader of an update descriptor's `data` exists: the remaining `mutation.data` reads in `nested-mutations.ts` are of `create` descriptors. No code comment, no `any`, no new `as` in production code, and no change in `collection.ts` or under `packages/1-framework`.

**Type tests discriminate (F13).** The type test file was copied with `src` into `wip/` and compiled with the package's compiler options through the TypeScript API; the unchanged copy has no diagnostic. Each check was then removed in the copy:

- Without the parent-link intersection on the callback's result: the four parent-link tests (lines 81, 86, 91, 96) report an unused `@ts-expect-error`.
- With the object form's old `{ readonly [K in ParentLinkFields]?: never }` on a relation with no parent link field: the tests at lines 118 (`name: user.invitedById` on `author`) and 123 (`author.update(() => 1)`) go red.
- With `undefined` in place of the variant value on `VariantRelationMutator`: the two variant tests without `where` (lines 141, 158) report that `priority` does not exist.
- With `Values` in place of `ExactUpdateValues<Values, …>`: the tests for another codec, a nullable expression, an unknown key, the two record-holds-the-key cases, the discriminator and the variant field all go red.

The first test asserts the accessor and tools types exactly, so the callback parameters are not `any`.

**Run time, PGlite** (probe test file in `test/integration/test/sql-orm-client/`, deleted afterwards). One `users.where({ id: 1 }).update(…)` with every shape, a `posts.where({ id: 12 }).update({ author: … })`, and an empty callback:

- one-to-many `updateAll`: `UPDATE "public"."posts" SET "title" = $1, "views" = "posts"."views" + 100 WHERE ("posts"."title" = $2 AND "posts"."user_id" = $3)`; stored `{ id: 10, title: 'A2', views: 101 }`.
- one-to-many `update` after `where`: `UPDATE "public"."posts" SET "title" = $1, "views" = "posts"."id" WHERE ("posts"."id" = $2 AND "posts"."id" = $3 AND "posts"."user_id" = $4)`; stored `{ id: 11, title: 'B2', views: 11 }`.
- one-to-one: `UPDATE "public"."profiles" SET "bio" = upper("profiles"."bio") …`; stored `'OLD'`.
- the record holds the key, self-relation `invitedBy`: `UPDATE "public"."users" SET "name" = "users"."email" WHERE ("users"."id" = $1 AND "users"."id" IN (SELECT "users_2"."invited_by_id" … AS "users_2" …))`; user 2 stored with name `'grace@example.com'`. `Post.author`: `SET "email" = "users"."name"`; user 3 stored with email `'Linus'`.
- many-to-many `updateAll`: `SET "name" = lower("tags"."name") || '!'`; tag `t1` stored `'go!'`. Many-to-many `update`: `SET "name" = "tags"."id"`; tag `t2` stored `'t2'`. Tag `t3`, linked to another user, unchanged.
- `() => ({})`: no statement after the parent's read.

**Hostile values.** `"'); DROP TABLE posts; --"` returned as a plain value from a nested `updateAll` (posts), a nested `update` on a one-to-one (profile) and a many-to-many (tags), and interpolated into `fns.raw` in a nested `updateAll` (`length(${hostile})`) and a nested `update` on a self-relation (`${u.name} || ${hostile}`). Every one is a bound parameter (`$1`, `$2`, `?1`, `?2`) on PGlite and SQLite, the string is stored verbatim in each row, and `posts` still exists.

**Variants, PGlite and SQLite** (SQLite with a PSL contract built in the probe, as `nested-variant-disconnect-sqlite.test.ts` does): `tasks.variant('feature').updateAll(cb)` without `where` (the accessor has `priority` at run time), `variant('bug').where(…).updateAll(cb)` reading `severity` from the base table, `variant('bug').where(…).update(cb)`, and `TaskComment.task.variant('feature').update(cb)` without `where`. Stored rows on both databases: `1 'high crash'`, `2 'feature'`, `3 'Search (feature)'`, `4 'Other'` (other project, unchanged), `5 'none hang'`. Reading `priority` (the variant's own table) in a nested callback is refused by PGlite with `missing FROM-clause entry for table "features"` (`42P01`), as the spec says for slice 7.

**Rule cited by the spec, both sides, SQLite without `db.returning`** (the `without-returning-sqlite` fixture): a nested `updateAll` setting `id` by `${post.id} + 100` and a nested `update` setting `id` by `${post.id} + 200` both run (stored ids `101` and `202`); the top-level `db.Post.where(…).updateAll((p) => ({ id: … }))` is refused with `ORM.CAPABILITY_MISSING` before any statement. The parent-link refusal is covered by the unit test and was not re-run on a database.

**Test size.** 372 test lines. No test duplicates another closely enough to remove: the five SQL rows are the done condition's three shapes times two methods (a to-one relation has no `updateAll`), and the parent-link test uses a cast because the spec's done condition asks for the run-time refusal. Of the type tests, the `inviter.update` line in "update on a relation the record holds the key for" covers the same shape as `author.update` on the line above; it could go to save 1 line, but that is not worth a finding.

**The two slow diagnostics tests.** Each file was run alone with `pnpm test test/<file>.test.ts` in the package, three times, at HEAD. Integration suites of other worktrees were running on the machine throughout (load average 23–26 on 6 cores); no run of this review overlapped another run of this review.

| File | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| `codec-field-diagnostics.test.ts` | passed (file 5.96 s) | timed out, 9,495 ms | timed out, 8,803 ms |
| `collection-methods-diagnostics.test.ts` | timed out, 10,294 ms | timed out, 8,591 ms | passed (file 8.88 s) |

Each file passes in isolation when the machine has room and times out against the 8 s `typeScriptCompilation` limit when it does not. To decide whether this dispatch makes them slower, the reviewer compiled each test's fixture exactly as the test does (same virtual file, the package's `tsconfig.json`, the TypeScript API) against a scratch copy of `src` at HEAD and at `7203ec41c55a4`, interleaved, twice each. The checker's counts are identical: the `where` fixture 8,022 types and 23,073 instantiations at both commits, the collection-methods fixture 7,736 types and 22,432 instantiations at both commits, with the same diagnostics. The fixtures never instantiate the relation mutator types this dispatch changes. Wall times overlapped (HEAD 5.5–9.6 s, base 6.0–10.2 s), so the time goes into building the program, not into the changed types. The type changes of this dispatch do not plausibly slow these tests; the timeouts come from machine load: under the same load the base commit's fixture compile alone took up to 10.2 s, more than the 8 s limit. No finding.

The probes' output (SQL, parameters and stored rows) is in the gitignored `wip/pg-probe-out.txt` and `wip/sqlite-probe-out.txt`; the run logs of the two diagnostics tests are `wip/time-*.log`.

**Process note.** While setting up the scratch compile, a command whose `cd` failed wrote a probe `package.json` over the root `package.json` of the worktree. The reviewer restored it from `HEAD` (`git show HEAD:package.json > package.json`) within the same minute; the `pnpm install` that ran in between aborted before removing `node_modules`, and `git status` was clean afterwards.

## Orchestrator notes

- 2026-12-02. The operator settled the slice spec's three open questions before the build: the object form's type changes on a relation the record holds the key for; slice 7 owns a nested callback's read of a field in a variant's own table; the MySQL and MariaDB containers may be started from this worktree.
- The Drive trace emitter is outside this worktree, which the operator's instructions put off limits, so no trace event is emitted in this session.
- 2026-12-02, after round 1 of dispatch 1. Pull request #31299 merged, and the branch was rebased with `git rebase --onto origin/main 7203ec41c55a4`. The commit the round-1 note calls `26912e6ac02ad` is now `9ce18efb313e0`. From here the diff is measured against `origin/main`; the content is the same as against `7203ec41c55a4`.
- R1-1 is narrowed. The implementer adds the test for a relation callback inside the returned object. It does not add a test for a field a variant keeps in the base table copied to a non-null field: that call is refused by the nullability check, which the test "a nullable expression for a non-null field" already holds in place, and the slice has a line maximum. The row stays in the spec's edge-case table as a measured fact.
- R1-2, R1-3 and R1-4 go to the implementer as filed.
