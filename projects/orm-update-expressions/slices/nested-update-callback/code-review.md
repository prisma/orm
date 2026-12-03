# Code review — slice `nested-update-callback`

Maintained by the reviewer. The orchestrator writes only "Subagent IDs" and "Orchestrator notes".

## Subagent IDs

- Implementer: one agent, started for dispatch 1 and resumed for every later round. Its ID is held by the orchestrator session.
- Reviewer: one agent, started for the review of dispatch 1 and resumed for every later round. Its ID is held by the orchestrator session.

## Scoreboard

| Done condition (slice spec) | State |
|---|---|
| Nested `updateAll` and `updateFirst` (`update` before #31350) with a callback run on Postgres, SQLite, MySQL and MariaDB with one `UPDATE` | met (dispatch 2, round 1; re-run after the rebase onto `d546693bc1396`: the reviewer ran `update-callback.test.ts` and `unique-key-writes-sqlite.test.ts` on HEAD `322948c13c4ae`, 2 files, 8 tests passed; the orchestrator ran the MySQL live tests, 18 files, 184 passed, 1 skipped). |
| Negative type test for each listed rejection | met (dispatch 1, round 1). Each of the seven listed rejections has a test, and each test goes red when its check is removed in a scratch copy. The relation-callback test added in round 2 closes R1-1 as narrowed. Since #31342 the file is checked by the package's `tsc --noEmit` only; round 6 showed that run reports a removed and an inverted `@ts-expect-error`. |
| Type test: the callback after `variant(v)` receives the variant's fields with and without `where` | met (dispatch 1, round 1). |
| Unit tests for the three relation shapes and the parent-link refusal | met (dispatch 1, round 1). |
| No existing type test changes | met (dispatch 1, round 1). The diff adds two test files and changes no other test file. |
| The integration files in `test/integration/test/sql-orm-client/` that run a nested `updateFirst` or `updateAll`, and the MySQL live tests, pass on the last commit that changes code (as amended in `fd949439b05b7`) | open after the rebase. Before it, met (12 files, 188 tests; the five `ports/` files, 29 tests). On the rebased tip, where every nested call in those files is now `updateFirst` and the slice's code sits on #31350's, only `update-callback.test.ts` and `unique-key-writes-sqlite.test.ts` (implementer and reviewer) and the MySQL live tests (orchestrator) have run. The other ten `sql-orm-client/` files of the list and the five `ports/` files have not run on `322948c13c4ae` (round 6 note). |
| "API changes" text | met (dispatch 3, round 1), with `update` read as `updateFirst` and `RelationMutationUpdate` as `RelationMutationUpdateFirst` after #31350. Break records: the five `8.0.0-rc.28` records the slice renews match `apiFingerprint` of the committed `api.txt` (round 6). |
| At most 1,000 changed hand-written lines (against `origin/main` since the rebase) | met: 822 (784 added, 38 removed; `projects/` and `api.txt` left out; `api-breaks.json` counted). |

## Findings log

| ID | Severity | Where | What is wrong | Evidence | Change wanted | State |
|---|---|---|---|---|---|---|
| R1-1 | should-fix | `test/relation-mutation-update-callback.test-d.ts` | Dispatch 1's outcome asks for a type test for every row of "Pre-investigated edge cases" that names a compile result. Two rows that name a compile error have no test: "A relation callback inside the returned object" and "A field a variant keeps in the base table, copied to a non-null field of the base model". | A probe compiled `posts.updateAll(() => ({ comments: (c: unknown) => c }))` and `tasks.variant('bug').updateAll((t) => ({ title: t.severity }))` (also `task.variant('bug').update(…)` on `TaskComment.task`) against HEAD: each is `TS2345`, so the behaviour is right and only the tests are missing. | Add one `@ts-expect-error` test for each of the two calls in the "refuses" block. | resolved in `16c9e3c6f2e74`, narrowed by the orchestrator to the relation-callback test; the reviewer accepts the narrowing (round 2 note). |
| R1-2 | low | `test/relation-mutation-update-callback.test.ts`, row "update of one row of a one-to-many relation" | The mock answers the lookup `"posts"."id" = $1` with params `[2, 1]` by returning the row `{ id: 3 }`. A database cannot return that row for that filter, so the expected `UPDATE` holds `"posts"."id" = $2 AND "posts"."id" = $3` with `2` and `3`, a statement that matches no row (F33). The other rows' mock answers are consistent with their filters. | Lines 64–75 of the test, together with `setNextResults` at line 33–36. On PGlite the same call with `where({ id: 11 })` sends `… "posts"."id" = $2 AND "posts"."id" = $3 …` with `11, 11`. | Filter on the id the mock returns (`posts.where({ id: 3 })`), and update the expected params. | resolved in `16c9e3c6f2e74` |
| R1-3 | low | `src/types.ts`, `RelationUpdateCallback` | The type is exported but used only inside `types.ts`. Slice 4's counterpart, `UpdateCallback` in `collection.ts`, is not exported. | `grep -rn RelationUpdateCallback src test` finds only the declaration and the two signatures in `types.ts`. | Remove `export`. | resolved in `16c9e3c6f2e74` |
| R1-4 | low | `test/relation-mutation-update-callback.test-d.ts`, test "updateAll on a one-to-many relation takes a plain value, a column of the same codec and raw SQL with the field codec" | The callback returns a plain value and `fns.raw`; it sets no field from a column, so the test's name says more than the test checks. | Lines 36–43. | Add a column copy of the same codec to the returned object (for example `id: post.views`), or drop "a column of the same codec" from the name. | resolved in `16c9e3c6f2e74` (`id: post.views` added) |
| R3-1 | should-fix | `upgrade-instructions/pending/relation-update-callback/app/instructions.md` and `extension/instructions.md`, the two bullets | Followed literally, the fragment lets the upgrade agent decide on its own whether code starts writing rows it never wrote. For a function that returns an object, such as `tags.updateAll(() => ({ name: 'x' }))`, it says "Keep it when that is what the code means; otherwise remove the relation's entry": the agent reads the code, sees it sets `name`, keeps it, and after the upgrade every tag of the user is renamed, where before nothing was written. For a function that does not return an object it offers "or return the values to set", which has the agent invent values that are then written. Either way the change in which rows a write reaches is never shown to the user (the class of slice 4's F1). | A probe compiled against `origin/main` and HEAD: `author.update(() => 1)`, `tags.updateAll(() => 1)`, `tags.where({ name: 'Go' }).update(() => 1)`, `task.update(() => 1)` and `task.variant('bug').update(() => 1)` compile on `origin/main` and are `TS2345` on HEAD; `tags.updateAll(() => ({ name: 'x' }))` compiles on both and now writes. The published `8.0.0-rc.25-to-8.0.0-rc.26` app guide handles the same kind of case with "Do not edit such a call: report it to the user … note that the condition would then match different rows than before, and ask". | In both fragments: for a function that does not return an object, remove the relation's entry (it wrote nothing) and drop "or return the values to set"; for a function that returns an object, do not edit or keep it silently: report the call to the user (file, relation, the values it returns), say that it wrote nothing before and will now write those values to the related rows the call reaches, and ask whether to keep it or remove the entry. | resolved in `abf8bbe3c437b`; one wording difference in the summary is R4-1 |
| R4-1 | low | `upgrade-instructions/pending/relation-update-callback/{app,extension}/instructions.md`, front matter `summary` | The summary says "Do not edit a call whose function returns an object, which now writes where it wrote nothing: report it to the user and ask." For `tags.updateAll(() => ({}))` that is untrue: the call still writes nothing, and the body says so and excludes `{}` from the report ("an object other than `{}`"). An agent that reads only the summary reports and asks about a call that does not change. | Body, second bullet: "When the function returns an object other than `{}` …" and "A function that returns `{}` still writes nothing." Round 2's unit test "sends no statement for the relation when the callback returns an empty object". | In both summaries, say "returns an object with values" (or "an object other than `{}`") so the summary and the body give the same rule. | resolved in `0d72ec2878851` |
| S1 | should-fix | both upgrade fragments, `detection` and body | From the orchestrator's independent review: the detection missed a function passed by name (`author.update(touch)`), an arrow with a return type and a generic arrow; the body gave no action for an argument the agent cannot resolve; "inside a relation callback of `update()`" could make an agent skip a helper written elsewhere. | Logged as found by that review. | Two `matches` patterns, a rule on the receiver (a relation mutator wherever the call is written), and "Report to the user a call whose argument you cannot resolve to a function or an object." | resolved in `5b0a4e4fcf9c3` (round 5 note) |
| S2 | low | both upgrade fragments, summary and last paragraph | From the same review: `posts.updateAll({ title: 'x' }).data.title` no longer compiles, because the descriptor's `data` may be a function, and the fragments did not say so. | Reviewer's probe: compiles on `origin/main`; `TS2339` on HEAD for `updateAll(…).data.title` and `where(…).update(…).data.title`; with `typeof d !== 'function' ? d.title : undefined` it compiles on HEAD. | Say to check `typeof descriptor.data !== 'function'` before reading it. | resolved in `5b0a4e4fcf9c3` |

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

### Round 2 (dispatch 1 round 2, commit `16c9e3c6f2e74`; dispatch 2 round 1, commit `299e3e71b0068`)

The branch is rebased onto `origin/main`; round 1's `26912e6ac02ad` is `9ce18efb313e0`. `git diff 9ce18efb313e0 HEAD` outside `projects/` touches only the removed `export` in `types.ts`, the two dispatch-1 test files and the three dispatch-2 test files. Nothing under `packages/1-framework` or in `collection.ts` changed against `origin/main`.

**Dispatch 1 fixes.** R1-2: the lookup now filters on `id = 3`, the id the mock returns, and the expected `UPDATE` has params `['Published', 3, 3, 1]`. R1-3: `RelationUpdateCallback` is no longer exported. R1-4: the test now returns `id: post.views`, a column copy of the same codec. R1-1: the new test `posts.updateAll(() => ({ comments: (c: unknown) => c }))` is refused by `ExactUpdateValues`; with `Values` in place of `ExactUpdateValues` (the round-1 neutralisation N4) the returned object would be accepted, so the test discriminates.

**The narrowing of R1-1.** The reviewer checked whether dropping the base-table variant field test loses a check no other test holds. `t.severity` is nullable in the callback because `FieldNullable` reads the storage column (`tasks.severity` is nullable), not the contract field (`Bug.severity` is `nullable: false`). That is the accessor's general typing, used by every callback and `where` and not changed by this slice. The two parts this slice adds are each held already: the variant value reaching the callback's accessor (the variant type tests, which went red under neutralisation N3) and the refusal of a nullable expression for a non-null field (the nullable-expression test, red under N4). The narrowing loses no check of this slice.

**Dispatch 2, judged against the slice spec's first done condition and plan.md "Dispatch 2".**

- Each database has one test with two calls, a nested `where().updateAll(cb)` and a nested `where({ id }).update(cb)`, each returning a plain value, a column copy of the same codec and `fns.raw`. The `updateAll` call contains the shape of the third call under "At a glance" (`posts.where({…}).updateAll((post) => ({ <field>: post.<other field> }))`), with two more assignments.
- Each test asserts the parent results, the full list of statements sent (with params on Postgres), and the stored rows, with `toEqual`. Postgres and SQLite select `id` and `name` explicitly. The MySQL test's parent result `{ id: 1 }` has no `select`, but `Author` has only `id`, and the whole-shape rule's globs do not cover the MySQL live tests.
- Each nested write sends exactly one `UPDATE`; the nested `update` sends its lookup `SELECT … LIMIT 1` first, as the object form does.
- Scoping and binding (F13): the `UPDATE` text is compared whole, so an `UPDATE` without the parent filter (`"posts"."user_id" = ?3`, `` `Note`.`authorId` = ?3 ``) or an expression sent as a parameter (`?N` in place of `"posts"."id" + 100`) fails every test. On Postgres and SQLite the other parent's post (`id 20`, `views 1`) also matches the `updateAll` filter `views = 1`, so its unchanged stored row fails the test too if the scoping is lost. On MySQL the other author's note has body `'c'` and does not match `body = 'a'`, so there only the SQL text catches it; that is enough.
- No test double: every assertion is on a real database.

**Run, at HEAD.** `pnpm -C test/integration test test/sql-orm-client/update-callback.test.ts test/sql-orm-client/unique-key-writes-sqlite.test.ts`: 2 files, 8 tests passed, no type errors. The MySQL live tests with the URLs of this worktree's containers (ports 3307 and 3308): 18 files, 182 passed, 1 skipped; with `-t "relation's updateAll"` the new test passes on MySQL (176 ms) and on MariaDB (146 ms). `pnpm -C packages/3-targets/mysql/3-live-tests typecheck` (both `tsconfig.json` and `tsconfig.mariadb.json`) passes. On MySQL and MariaDB the stored rows (`11 'Edited' summary 'a'`, `12 'Edited' summary 'b'`, `3 'c'` unchanged) confirm that a nested write setting a key column by an expression runs without `RETURNING`, the case the spike left open.

**`fns.raw` sets the key column in every test.** Nothing is left untested because of it. Raw SQL on a non-key column goes through the same adapter `SET` rendering on every database, which slice 4's integration tests already run, and the nested path's ORM side is the same for any column (unit tests, `views: fns.raw…`). The key-column choice also tests the edge case "a key column set by an expression" on all four databases. The assignment order in each test (the column copy before the assignment that changes its source, or reading `id` before `id` is reassigned) gives the same stored rows on MySQL, which evaluates `SET` left to right (project decision 7).

**Size.** Dispatch 2 adds 217 lines. The SQLite test could have gone into `nested-mutations-sqlite.test.ts`, which has `User.posts` already, but its `posts` table has no non-link column of the same codec as another, and its harness records no statements, so a column and a statement recorder would have to be added there; the saving is under 15 lines. No other reduction of 15 lines or more loses no check: the `update` call on each database is required by the done condition, and the unit and type tests were reviewed for duplicates in round 1.

No new finding. Dispatch 1 and dispatch 2 are satisfied.

### Round 3 (dispatch 3 round 1, commits `9871358ed48c6` to `88ead25fa4e9f`)

Read the slice spec with its amendment in `d4d187057a308`, the diff `299e3e71b0068..HEAD` outside `projects/`, the upgrade-instruction README and the `record-upgrade-instructions` skill, and the published `upgrade-app.md` flow. No test suite was run (the orchestrator's integration run was in progress); one TypeScript compile of a probe file against scratch copies of `src` at `origin/main` and at HEAD was run under `wip/`.

**Facts in the README, checked against code and tests.**

- "It receives the related model's fields and the related model's `{ fns, indexes }`": `updateDataOf` calls `createModelAccessor(context, namespaceId, modelName, …)` and `createModelCallbackTools(context, modelName, tables)` with `modelName: relation.to` (`nested-mutations.ts`); type test "the callback receives the related model and the tools" pins both types. True.
- "The fields of the record being updated are not reachable inside it": the callback gets only the related model's accessor and tools; nothing of the parent is passed. True.
- Parent link, one-to-many and one-to-one, data in either form or an update default, type error and `ORM.ARGUMENT_INVALID` (`parent-link-column`): `RelationParentLinkFields` is `never` for a junction and for `N:1`, the target fields otherwise; a child-owned relation (one-to-many and one-to-one) reaches `addFilteredWrite`, which computes `set = updateValuesOf(related, updateDataOf(…))` (update defaults included, `withUpdateDefaults` in `storage-rows.ts`) and only then checks the link columns. Tests: the four parent-link type tests, the unit test "refuses the parent link set by an expression, before any statement", and the existing `filtered-writes-graph.test.ts` case "with an update default on the field linking the children to the parent". True.
- "It runs once, while `update()` prepares its statements and before any is sent … an error … rejects the promise `update()` returns and no statement is sent": unit tests "sends no statement … empty object" (`calls: 1`) and "rejects with the error the callback throws, before any statement" (`runtime.executions` empty, so not even the parent's read was sent). True.
- "When it returns no values, no `UPDATE` is sent for the relation and its update defaults do not apply": `withUpdateDefaults` returns the empty values without defaults when nothing is written, and `addFilteredWrite` / `addLinkedRowWrite` add no statement for an empty `set`. True.
- "A nested write reads no rows back after it writes, so it accepts a key column … set by an expression even when the contract does not require `db.returning`": the MySQL and MariaDB test of dispatch 2 (statements: lookup and `UPDATE` only; stored ids 11 and 12) and the round-1 SQLite probe without `db.returning`. True. An `include` on the parent's `update()` does read related rows afterwards, by the parent's link, which this slice keeps unchanged; the sentence is about the nested write and stays accurate.
- Variants, with and without `where`, base fields only in the returned object, read of a field in the variant's own table not supported yet: the four variant type tests, the type test "a field of the variant", the round-1 run-time probes (the accessor has `priority`; PGlite refuses `features.priority` with `42P01`). True; the last sentence is the one slice 7 rewrites.
- The README example (`posts.where({ title: 'Draft' }).updateAll((post, { fns }) => ({ title: 'Published', views: fns.raw… }))`) is the first row of the unit test `relation-mutation-update-callback.test.ts`, which compiles against the package fixture and sends `UPDATE "public"."posts" SET "title" = $1, "views" = "posts"."views" + 1 WHERE (…)`.
- "`updateAll` and `deleteAll` are available only in `update()` and only on a to-many relation" replaces "Both operations", which named those two: unchanged meaning.
- The skill sentence matches: a collection's `updateAll` and `updateAndCount` and a relation's nested `updateAll` and `update` take the callback; a collection's `update` and `upsert` do not (slice 5 rewrites that part, as planned).

Nothing states how a database evaluates `SET`, no metaphors, no hard-wrapped prose, and no other limit a later slice removes.

**Upgrade fragments.** An entry, not `changes: []`, is right: on `origin/main` `author.update(() => 1)`, `tags.updateAll(() => 1)`, `tags.where({ name: 'Go' }).update(() => 1)`, `task.update(() => 1)` and `task.variant('bug').update(() => 1)` compile and update nothing; on HEAD each is `TS2345`, and `tags.updateAll(() => ({ name: 'x' }))` compiles on both and now writes. The summary's claims (a relation the record holds the key for and a many-to-many relation; a function that returns `{}` still writes nothing) match. The detection pattern finds a function written in the call (`(…) =>`, `x =>`, `async`, `function`), spanning a line break, and also a collection's `updateAll((p) => …)`; the body tells the agent to leave other methods alone. The two cases that change behaviour are R3-1.

Audiences: the coverage check requires the `extension` declaration, because the pull request changes `packages/3-extensions/`. It does not require the `app` declaration (no change under `examples/`), but the lifecycle README says both audiences declare when both are affected, and application code is where these calls are. Extension code can make the same calls and the changed types are in the published `@prisma/orm-family-sql` surface, so the extension entry is not a no-op either. Neither is removable without dropping guidance; at 792 lines the slice has room for both.

**`api.txt`.** The recorded signatures match `src/types.ts`: `updateAll<Values>` and `update<Values>` with the union, the `data` member of both descriptors as `RelationMutationUpdateData`, `RelationMutationUpdateAllData` with `WithoutParentLink`, `RelationUpdateCallback` and `WithoutParentLink` as not exported, and `VariantRelationMutator` (exported from `./orm-client`) with its own `update` and `updateAll` and the `Pick` narrowed to `connect`, `delete`, `deleteAll` and `disconnect`. Nothing is exported that the "API changes" text does not name; `RelationMutator` keeps its text and changes through the two methods it reads, which the first item names.

`api:compat` was not run (it installs the last release, which fails locally). What can be inferred: the package is at `8.0.0-rc.26`, every record in `api-breaks.json` has `lastRelease: 8.0.0-rc.25`, and slice 4 recorded `Collection`, `RelationMutator` and `VariantRelationMutator` as type breaks when it added the callback to `updateAll`. This slice narrows what `update` and `updateAll` accept on a relation with no parent link field and adds a type parameter, so CI's `api:compat` against `8.0.0-rc.26` will probably ask for type-break records for at least `RelationMutator` and `VariantRelationMutator` (and perhaps for the exports that reach them through `MutationUpdateInput`, such as `Collection`). Whether it does, and for which exports, stays unknown until CI runs.

**Verdict for this round.** One finding, R3-1.

### Round 4 (dispatch 3 round 2, commit `abf8bbe3c437b`; final scoreboard)

**R3-1, read as an upgrade agent would follow it.** The two fragments are identical.

- `author.update(() => 1)`: matched by the detection; the body's first bullet applies: the call no longer compiles (true: `TS2345` on HEAD, compiles on `origin/main`), it wrote nothing before, remove that operation or the relation's entry, and report each removal to the user. Behaviour is kept and the user sees the change.
- `tags.updateAll(() => ({ name: 'x' }))`: the second bullet applies: do not edit, do not keep silently, report the file, relation and values, say it wrote nothing before and will now write, and ask. True on both counts (compiles and writes nothing on `origin/main`; compiles and writes on HEAD).
- `tags.updateAll(() => ({}))`: the second bullet excludes `{}`, and "A function that returns `{}` still writes nothing" leaves it alone. True: `() => ({})` compiles on HEAD and sends no statement (unit test). The front-matter summary does not make this exception: R4-1.
- A collection-level `updateAll((p) => …)`: matched by the detection; "leave other methods of those names alone" applies. Unchanged by this slice.

The statements about the old behaviour (a relation the record holds the key for and a many-to-many relation accepted any function and updated nothing) match the round-3 probe. R3-1 is resolved.

**Integration files that run a nested `update` or `updateAll`.** A multi-line search of `test/integration/test` for a relation callback that calls `update` or `updateAll` on its mutator (directly or after `where` or `variant`) finds, in `sql-orm-client/`, exactly the files of the implementer's list except `nested-variant-disconnect-sqlite.test.ts`, which the list adds. Outside `sql-orm-client/`, five files run a nested `update` or `updateAll` in the object form and are not in the list:

- `ports/engines/new/regressions/prisma_8265/prisma_8265.test.ts` (`.updateAll({ external_id: 'changed' })`)
- `ports/engines/writes/nested_mutations/already_converted/nested_update_many_inside_update.test.ts` (`child.where({ c: 'c' }).updateAll({ c: 'newC' })`)
- `ports/engines/writes/nested_mutations/nested_update_inside_update/nested_update_inside_update.test.ts` (`parent.update({ non_unique: 'updated' })`)
- `ports/engines/writes/unchecked_writes/unchecked_nested_update_many/unchecked_nested_update_many.test.ts` (`a.where({ id: 1 }).updateAll({ b_id: 123 })`)
- `ports/prisma/functional/blog-update/blog-update.test.ts` (`profile.update({ … })`, `posts.updateAll({ … })`)

They reach the code this slice changed (`copyOf` in the mutator, `updateDataOf` in both write paths) with the object form. The done condition as amended names `sql-orm-client/` only, so they are not required by it; they run in the merge queue. Running them locally is five light files and would close the gap before the merge queue; that is the orchestrator's call, not an implementer finding.

**DCO.** Every commit in `origin/main..HEAD` (18 commits) carries `Signed-off-by: Steven McClankerton <tatarintsev@prisma.io>`.

**Size.** 792 changed lines (764 added, 28 removed) outside `projects/` and `api.txt`, of the 1,000 maximum.

**Verdict for this round.** One finding, R4-1 (low, a few words in each summary). Everything else in the slice's done conditions is met.

### Round 5 (commits `0d72ec2878851` and `5b0a4e4fcf9c3`; scoreboard closed)

Both commits change only the two upgrade fragments, which stay identical.

**R4-1.** The summary now says "Do not edit a call whose function returns an object other than `{}`", the same rule as the body. Resolved.

**S1, followed literally.**

- `author.update(touch)`, where `touch` returns `{ name: 'x' }`: found by the second pattern; the receiver is a relation mutator; the argument is a name, so the agent looks at its definition, finds a function and keeps the call for the bullets; it returns an object other than `{}`, so the agent reports it and asks. True: the call compiles on `origin/main` and on HEAD (probe), and on HEAD it now writes.
- `const touchAuthor = (a) => a.update(() => ({ name: 'x' }))`: found by the first pattern; the body's rule on the receiver ("the argument of a relation callback of `update()` … wherever the call is written, such as in a helper that takes the mutator") covers `a`; report and ask.
- `posts.update(data)` with an object variable: found by the second pattern; the argument is a name whose definition is an object, so the call is not kept, and "Calls that pass an object do not change" applies. Nothing is edited.

The two patterns were tested with `new RegExp(pattern)` and no flags, as the upgrade flow builds them, on 16 inputs: each of the cases above, an arrow with a return type, a generic arrow, `async u =>`, `function`, a line break after `(`, `this.touch` and a typed parameter all match; `author.update({ name: 'x' })`, `updated(x)` and a collection's `update({ … })` do not. A list of several patterns, any of which makes a file a hit, is how the published `8.0.0-rc.25-to-8.0.0-rc.26` guide writes them; `scripts/check-upgrade-coverage.mjs` does not compile the patterns, so nothing there constrains them. S1 is resolved.

One wording note, not a finding: the body uses "keep" for "select for the steps below" ("keep the calls made on a relation mutator", "For each kept call") and later for "leave in the code" ("do not keep it silently"). The bullets say what to do with each kept call, so an agent that follows them is not misled.

**S2, confirmed by a probe.** Against a copy of `src` at `origin/main`, `posts.updateAll({ title: 'x' }).data.title` and `posts.where({ id: 1 }).update({ title: 'x' }).data.title` compile; at HEAD both are `TS2339`, and `typeof d !== 'function' ? d.title : undefined` compiles. The summary and the last paragraph say this. The detection does not find a file that only reads `.data`, but such code fails the upgrade flow's typecheck with an error, and the summary gives the fix, so nothing changes silently. S2 is resolved. The "API changes" text already names the changed `data` member.

**Summary and body agree** on every rule: removal of a call whose function does not return an object, report and ask for one that returns an object other than `{}`, and the `typeof` check.

**Scoreboard closed.** Every done condition is met. The five `ports/` files named in round 4 were run by the implementer (5 files, 29 tests passed). 794 changed lines. No open finding. The only thing that stays unknown is whether CI's `api:compat` asks for break records (round 3 note).

### Round 6 (rebase onto `d546693bc1396`, #31350; HEAD `322948c13c4ae`)

**Same feature, new names.** Compared the changed lines of `git diff $(merge-base backup/nested-update-callback-pre-rebase-3 origin/main)..backup/nested-update-callback-pre-rebase-3` with `git diff origin/main..HEAD`, both outside `projects/` and `api.txt`, file by file. Every difference is one of:

- #31350's rename: `update` → `updateFirst`, `delete` → `deleteFirst`, `kind: 'update'` → `'updateFirst'`, `RelationMutationUpdate` → `RelationMutationUpdateFirst`, in code, test names and prose;
- the formatter re-wrapping a line the longer name made too long (`SingleRowRelationMutator<…>['updateFirst']` over several lines, `posts.where({ id: 3 }).updateFirst(…)` split in the unit test);
- the upgrade fragment's detection (`\.update(?:First|All)?\(`) and its sentence that the code says `update` until `orm-update-first-delete-first` is applied;
- the break records: before the rebase the slice renewed three `8.0.0-rc.26` records; after it, `393b0dc8f8f5a` returns those to main's text (the last release is `8.0.0-rc.28`, so `rc.26` records are not checked) and `322948c13c4ae` renews five `8.0.0-rc.28` records #31350 added.

`nested-mutations.ts` has no difference at all; `relation-mutator.ts` differs only in the method name and `kind`. Nothing else differs.

**Source.** `SingleRowRelationMutator.updateFirst<Values>(data: RelationMutationUpdateAllData<…> | RelationUpdateCallback<…, VariantValue, …, Values>)`; `FilteredRelationMutator.updateAll<Values>` likewise; `VariantRelationMutator` picks only `connect`, `disconnect`, `deleteAll`, `deleteFirst` and declares `updateAll` and `updateFirst` itself with `VariantValue`; `isRelationMutationDescriptor` accepts `isRecord(data) || typeof data === 'function'` for `kind === 'updateFirst'` (`relation-mutator.ts` line 149); `updateDataOf` is called from `addLinkedRowWrite` (line 607) and `addFilteredWrite` (line 994). No `update` or `delete` member on the mutator or the collection; `collection.ts` has no change against `origin/main` (its remaining `update:` keys are `upsert`'s).

**Type tests still test (point 3).** The package's `tsconfig.json` includes `test`, and its `typecheck` script is `tsc --noEmit`; `vitest.config.ts` no longer enables typecheck. Temporary edit of `test/relation-mutation-update-callback.test-d.ts`: removed the `@ts-expect-error` above `posts.updateAll(() => ({ userId: 2 }))` and added one above `tags.where({ name: 'SQL' }).updateFirst((tag) => ({ name: tag.name }))`. `pnpm --filter @internal/sql-orm-client typecheck` exited 2 with exactly two errors:

```
test/relation-mutation-update-callback.test-d.ts(69,5): error TS2578: Unused '@ts-expect-error' directive.
test/relation-mutation-update-callback.test-d.ts(83,21): error TS2345: Argument of type '() => { userId: number; }' is not assignable to parameter of type 'RelationMutationUpdateAllData<Contract, "Post", "userId", "public"> | RelationUpdateCallback<Contract, "…
```

Both edits reverted; `git status --short` empty afterwards.

**Upgrade fragments (point 4).** The two fragments are identical. The two patterns, built as `new RegExp(pattern)` with no flags, were run on 20 inputs: `update(`, `updateFirst(` and `updateAll(` with an arrow, a typed arrow, a generic arrow, `async`, `function`, a bare-name arrow, a name or `this.touch`, and a line break after `(` all match; an object argument, `updateAndCount((p) => …)` and `updateFirstX(…)` do not. Every case of `wip/fragment-pattern-check.txt` gives the result the implementer recorded.

Applying the two fragments in either order:

- `orm-update-first-delete-first` first: its step 1 renames `author.update(() => 1)` to `author.updateFirst(() => 1)` because of `TS2339`; the remaining `TS2345` names no `update` or `delete` method, so its step 3 leaves it. This fragment's first pattern then finds `.updateFirst(() =>` and the body has the call removed and reported. `author.update(() => ({ name: 'x' }))` becomes `updateFirst` and this fragment reports it and asks. `tags.updateAll(…)` is not touched by the rename and is reported here.
- This fragment first: the patterns find `.update(` too, and the body says the code says `update` until the rename is applied and the rules apply the same way; a call removed here is not renamed later, and a reported call keeps `update` until the rename fragment renames it.

No statement contradicts the other fragment. The rename fragment's "Their arguments and results are unchanged" is about the rename; this fragment is the change to the arguments, and both ship in the same guide.

**Break records (point 5).** `node wip/r6-fp.mjs` recomputes `apiFingerprint(api.txt, path, export)` from the committed `packages/9-public/@prisma/orm-family-sql/api.txt` for every `8.0.0-rc.28` record:

```
ok   ./orm-client Collection type 56394db51d17c50f 56394db51d17c50f
ok   ./orm-client Collection value 56394db51d17c50f 56394db51d17c50f
ok   ./orm-client RelationMutator type 1794fda08bf45533 1794fda08bf45533
ok   ./orm-client VariantRelationMutator type 1794fda08bf45533 1794fda08bf45533
ok   ./orm-client orm value aa06a9957aba71ed aa06a9957aba71ed
mismatches 0
```

The other seven packages with `8.0.0-rc.28` records (`orm-extension-supabase` 2, `orm-family-mongo` 4, `orm-mariadb` 1, `orm-mongo` 2, `orm-mysql` 3, `orm-postgres` 1, `orm-sqlite` 1) have no change under `packages/9-public` against `origin/main`, and every one of their records matches its committed `api.txt` (0 mismatched). The implementer's `api:check` reports all 21 lists match the build.

Exports whose fingerprint this slice changes against `origin/main`: `Collection`, `CreateInput`, `MutationUpdateInput`, `RelationMutator`, `VariantRelationMutator`, `orm`. `CreateInput` and `MutationUpdateInput` have no record, but #31350 changed both of their fingerprints too and main carries no record for them, so `api:compat` does not report a break for them; the slice's set is #31350's. The extended reasons stay true about #31350's rename and add what this slice changes (a relation's `updateFirst` and `updateAll` take a callback; the object form on a relation with no parent link field no longer accepts a function). `api:compat` itself was not run.

**README and skill reference (point 6).** Every method the slice's text names exists (`updateFirst`, `updateAll`, `updateAndCount`, `upsert`, `deleteAll`, `deleteFirst`); the section "Updating with expressions" now ends "A collection's `updateFirst` and `upsert` take the object form only", which replaces main's "`updateFirst`, `upsert` and the nested writes of a relation take the object form only" instead of adding beside it; the related-row sections carry main's renamed text plus the slice's sentences once each; the skill sentence replaces main's "Only `updateAll` and `updateAndCount` take the callback; `updateFirst`, `upsert` and nested writes take the object form only". No sentence repeats or contradicts main's text. The statements checked in round 3 still hold for the renamed methods.

**Run (point 7).** `pnpm --filter @internal/sql-orm-client test test/relation-mutation-update-callback.test.ts`: 1 file, 9 tests passed (`wip/r6-unit.txt`). `pnpm -C test/integration test test/sql-orm-client/update-callback.test.ts test/sql-orm-client/unique-key-writes-sqlite.test.ts`: 2 files, 8 tests passed (`wip/r6-integration.txt`); both assert the whole statement list and the stored rows.

**Gate after the rebase.** The implementer's `wip/gate-integration.txt` ran the same two integration files only. The done condition names every `sql-orm-client/` file that runs a nested `updateFirst` or `updateAll`: the other ten files of the round-4 list (`nested-mutations`, `nested-mutations-sqlite`, `nested-update-defaults`, `nested-update-defaults-sqlite`, `nested-variant-mutations`, `nested-variant-disconnect-sqlite`, `mn-filtered-writes-sqlite`, `mn-filtered-writes-composite`, `mn-nested-write`, `without-returning-sqlite`) and the five `ports/` files have not run with the slice's code on top of #31350. That is the orchestrator's gate; the scoreboard row is open until it runs.

**Findings.** None.

## Orchestrator notes

- 2026-12-02. The operator settled the slice spec's three open questions before the build: the object form's type changes on a relation the record holds the key for; slice 7 owns a nested callback's read of a field in a variant's own table; the MySQL and MariaDB containers may be started from this worktree.
- The Drive trace emitter is outside this worktree, which the operator's instructions put off limits, so no trace event is emitted in this session.
- 2026-12-02, after round 1 of dispatch 1. Pull request #31299 merged, and the branch was rebased with `git rebase --onto origin/main 7203ec41c55a4`. The commit the round-1 note calls `26912e6ac02ad` is now `9ce18efb313e0`. From here the diff is measured against `origin/main`; the content is the same as against `7203ec41c55a4`.
- R1-1 is narrowed. The implementer adds the test for a relation callback inside the returned object. It does not add a test for a field a variant keeps in the base table copied to a non-null field: that call is refused by the nullability check, which the test "a nullable expression for a non-null field" already holds in place, and the slice has a line maximum. The row stays in the spec's edge-case table as a measured fact.
- R1-2, R1-3 and R1-4 go to the implementer as filed.
- 2026-12-02, after round 5. An independent review of the whole diff, by a reviewer with no prior context who did not read this file, found no defect in the code, the types, the SQL, the tests or the README. Two of its findings went to the implementer and are logged above as S1 and S2. Its third, a README sentence or a live test for the left-to-right evaluation of `SET` on MySQL and MariaDB, is declined: the operator had that text and those tests removed in slice 4.
- The operator answered that a local run of the whole integration suite is not wanted, and a hook forbids it. The final integration gate is the 12 files under `test/integration/test/sql-orm-client/` and the 5 under `test/integration/test/ports/` that run a nested `update` or `updateAll`, plus the MySQL live tests.
- After round 5, `main` gained #31296 (slice 1, typed `fns` conditions) and the branch was rebased onto it with `git rebase origin/main`, without conflicts. The commit ids in the round notes are those before this rebase. The implementer re-runs the gates on the rebased branch before the pull request opens.
- 2026-12-03, at the operator's request, the branch was rebased onto `origin/main` at `d546693bc1396` a third time, after the pull request (#31339) had opened. Main had gained #31350, which renames the single-row writes: a collection's and a relation mutator's `update` and `delete` are `updateFirst` and `deleteFirst`, and `RelationMutationUpdate` is `RelationMutationUpdateFirst`. The implementer resolved the conflicts (`types.ts`, the README, the skill reference, `api.txt`) and renamed this slice's tests, README text and upgrade fragments in five commits on top. The commit ids in rounds 1 to 5 are those before this rebase. The tip before it is kept on the local branch `backup/nested-update-callback-pre-rebase-3`.
- The slice spec, the dispatch plan, the spike record and the round notes before round 6 say `update` for the single-row method, as it was named when they were written. Since #31350 that method is `updateFirst`; the design, the edge cases and the done conditions are otherwise unchanged. Those texts are left as written, as #31350 left `projects/`.
- The integration gate was run again on the rebased tip `322948c13c4ae`: the 12 files under `test/integration/test/sql-orm-client/` and the 5 under `test/integration/test/ports/`, 17 files and 217 tests passed; the MySQL and MariaDB live tests, 18 files, 184 passed and 1 skipped. This closes the scoreboard row round 6 left open.
- Size after the third rebase: 822 changed hand-written lines against `main` (784 added, 38 removed).
