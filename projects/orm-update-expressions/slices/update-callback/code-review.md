# Code review — slice `update-callback`

Maintained by the reviewer. The orchestrator writes only "Subagent IDs" and "Orchestrator notes".

## Subagent IDs

- Implementer: `a1a7db724935f756a` (dispatch 1 onward; Opus, medium effort)
- Spike (before the spec, not resumed): `abd52c9cc82803f99`
- Reviewer: `a41919ab9cdebc744` (round 1 onward; Opus, high effort)
- From 2026-12-03 (changes of the second walkthrough) a fresh implementer and a fresh reviewer are used. The orchestrator chose the swap: each of the two persistent subagents held a context of about 450,000 to 490,000 tokens, which every further step would read again. Their IDs are added here when they start.
- Implementer for the changes of the second walkthrough: `af4b1970c8c1ecd5c` (Opus, medium effort)
- Reviewer from round 11: `a724e657e6779d426` (Opus, high effort)
- Implementer for the fixes of round 11 (F7 to F10) and for the rebase onto `53203cbb99998`: `a8643e329cfdaf668` (Opus, medium effort)
- Reviewer of round 12: `a3e3fd3e8d93df8b7` (Opus, high effort)

## Orchestrator notes

- The base of this slice is commit `7203ec41c55a4` (slice 4, pull request #31299). Diffs and the line budget are measured against it.
- The done condition on the whole integration suite was replaced on 2026-12-02: the operator confirmed that a full local run is not wanted, and a hook refuses it. The integration files that cover the change are run on the final commit; the merge queue runs the whole suite. The scoreboard row follows the amended slice spec.
- The Drive trace emitter is not available in this worktree (`pnpm drive:emit` is not a script here), so no trace events are written for this slice.
- After round 12 the operator asked, in a walkthrough on 2026-12-04, for one more change: the `MutationUpdateInput` member is removed from the parameter union of the private method `#updateData`, because that type is `ScalarUpdateValues & UpdateRelationFields` and is accepted as `ScalarUpdateValues` (commit "refactor(sql-orm-client): #updateData lists each accepted type once", one deleted line). It was not sent to the reviewer. The implementer (`a4a56e15637f259e5`) ran the package typecheck, the repo-wide typecheck (no `error TS`), the two update test files, lint, the build and `api:check` (`api.txt` unchanged). The slice is 980 changed hand-written lines with it.

## Scoreboard

State at `a7a67a38518ec` on `origin/main` `53203cbb99998` (round 12). The method is `updateFirst` since #31350. Since round 11 the source and tests changed only by the F7 test; the last rebase changed only the break-record commit (round 12, point 5).

| Done condition (slice spec) | State |
|---|---|
| `updateFirst` with a callback runs on Postgres, SQLite, MySQL and MariaDB, returns the updated row, one `UPDATE` carries the assignments | met (dispatch 2; after the rebase `wip/gate-int-*.log` and `wip/gate-mysql-live.log`, 186 passed, 1 skipped; reviewer re-run in round 11) |
| A relation callback beside an expression runs on Postgres | met (PGlite, `update-callback.test.ts`; re-run in round 11; on the new base the implementer's five integration files pass, `wip/r13/integration-*.log`) |
| On MySQL, a key column set by an expression is refused with `ORM.CAPABILITY_MISSING` before any statement | met (MySQL and MariaDB, `orm-writes.ts`, `wip/gate-mysql-live.log`) |
| Negative type test for each listed rejection | met: all seven exist; in round 11 each check (codec, nullability, list, `ExactKeys`) was removed in turn and the tests that guard it failed |
| On a model without relations, negative type tests for an unknown key, a wrong plain value and a column of another codec, each failing when the change to `MutationUpdateInput` is reverted | met (round 11: with `UpdateRelationFields` replaced by `RelationMutationFields`, exactly the four tests of that `describe` fail) |
| No existing type test is changed or removed, other than the four port-test lines and the tests that expected the object form to refuse an expression (amendment 4) | met: against `d546693bc1396`, `update-all-callback.types.test-d.ts` has only additions; `codec-async`, `codec-input-types` and `generated-contract-types` strip the expression member with `Exclude<…, Expression<ScopeField>>` and assert the same plain types as before; the three port files have their 4 lines |
| Object form of `updateFirst`, `updateAll`, `updateAndCount`: a column of the codec accepted; another codec, a nullable expression, a list expression refused; `upsert` still refuses an expression | met (`update-object-form.types.test-d.ts`; each negative test fails when its check is removed, the `upsert` test fails when `upsert` takes `ScalarUpdateValues`). Round 12: on the base with #31359, an expression typed `ListScopeField` is refused for a field that is not a list in all three methods and the callback, and accepted for a list field; the package typecheck has 0 errors. The object form now also has a run-time test of an expression (F7) |
| The integration files that cover the change pass locally on the final commit (amended 2026-12-02) | met at `a4c99836276aa`; since then no source file changed and the last rebase did not change this branch's code. Reviewer run in round 11 of the 12 files (9 under `test/sql-orm-client/` and the 3 port files), 167 passed, no type errors (`wip/r11/integration-12.log`, `wip/r11/integration-ports.log`) |
| At most 1,000 changed hand-written lines | met: 981 against `53203cbb99998` (922 insertions, 59 deletions, without `projects/`, `api.txt` and `api-breaks.json`); 997 with the break records (round 12) |

## Findings log

### F1 — must-fix — the callback of a model without relations is not type-checked

**Status: closed in round 2** by `1a631b0404789` (private `UpdateRelationFields`, `unknown` for a model without relation names, used in `MutationUpdateInput` and `MutationUpdateValues` only). Evidence under "Round 2 (dispatch 1)".

- **Where:** `packages/3-extensions/sql-orm-client/src/collection.ts:2417-2428` (the `data` union of `update`), caused by `src/types.ts:2741-2754` (`RelationMutationFields`) as used in `MutationUpdateInput` (`types.ts:2884-2892`) and `MutationUpdateValues` (`types.ts:2894-2902`).
- **What is wrong:** for a model with no relation, `RelationMutationFields<…, 'update'>` is `Partial<{}>`, that is `{}`. `MutationUpdateInput` is then `Partial<row> & {}`, which is not a weak type (an intersection is weak only when every member is), so TypeScript accepts any function as a `MutationUpdateInput`. An `update` callback then matches the object-form branch of the union, and `ExactMutationUpdateValues` never applies: an unknown key, a wrong plain value, a column of another codec, and a callback that returns `5` all compile. At run time the callback runs (`#updateData` checks `typeof data === 'function'`) and its unchecked result goes to `parseMutationInput`. This contradicts the spec's edge-case rows "an unknown key … compile error" and "a column of another codec, … a wrong plain value … compile errors" for every model without relations: `Tag`, `Comment`, `Role` of the test contract, every model of the `scope-namespace` fixture, the `User` of the SQLite harness in `unique-key-writes-sqlite.test.ts`. `updateAll` is not affected: `ScalarUpdateInput` has no `{}` member and stays weak.
- **Evidence (scratch type test, `pnpm test test/zz-review-probe.types.test-d.ts` in the package, deleted since):**
  - `comments.where({ id: 1 }).update(() => ({ nope: 1 }))` on `Collection<TestContract, 'Comment'>` compiles.
  - `tags.where({ id: 'a' }).update(() => ({ name: 1 }))` on `Collection<TestContract, 'Tag'>` compiles (`name` is text).
  - `tags.where({ id: 'a' }).update(() => 5)` compiles; `posts.where({ id: 1 }).update(() => 5)` is refused.
  - `expectTypeOf<() => number>().toExtend<MutationUpdateInput<TestContract, 'Tag'>>()` passes; the same with `'Post'` fails.
  - On `orm<ScopeContract>().scope.Audit.where({ id: 1 })`: `update(() => ({ title: 'x' }))`, `update(() => ({ nope: 1 }))` and `update(() => ({ message: 1 }))` compile, while `update({ title: 'x' })` and `updateAll(() => ({ title: 'x' }))` are refused.
  - The type itself is correct: `const v: ExactMutationUpdateValues<{ nope: number }, ScopeContract, 'Audit', 'scope'> = { nope: 1 }` is refused. Only the union lets the callback through.
- **Change wanted:** make a function not assignable to the object-form branch for a model without relations, and keep `MutationUpdateValues` from accepting a function for the same reason. One shape: `RelationMutationFields` gives `unknown` instead of `{}` when the model has no relation, as `WithoutDiscriminator` does for a model without a discriminator; check its other uses (`MutationCreateInput`, `AtLeastOne<…>` in `MutationCreateInputWithRelations`, `ConflictRowRelationFields`), or confine the change to `MutationUpdateInput` and `MutationUpdateValues` if that is simpler. Another shape is the implementer's choice. Add negative type tests for `update` on a model without relations (the test contract's `Tag` or `Comment`): an unknown key, a wrong plain value, a column of another codec. Each must fail when the fix is reverted. If the fix changes an existing type test, stop and report it, because the spec allows no such change.

### F2 — low — the README's order of assignments leaves out what `update`'s relation callbacks add

**Status: closed in round 7** by `1cd7615804c7e`.

- **Where:** `packages/3-extensions/sql-orm-client/README.md:152` (the paragraph "The assignments are sent in the order the callback returns them, followed by the model's update defaults"). The merge in `61c228e90f949` made the paragraph cover `update`.
- **What is wrong:** for `update`, a relation callback can add assignments to the same `UPDATE`.
  - A to-one `connect` or `create` sets the foreign key. `Update.execute` merges that payload after the statement's own `SET`: `{ ...this.ast.set, ...payload }` in `statement-graph/update.ts`. So the foreign key comes after the callback's values and after the update defaults.
  - A to-one `disconnect` adds its `null` before the defaults (`withUpdateDefaults` in `statement-graph/storage-rows.ts`).
  - The paragraph reads as the complete list. It is not false for `updateAll` and `updateAndCount`, which take no relation callback.
- **Evidence:** round 1's mock-runtime probe A. `update((p) => ({ title, views: p.userId, author: (a) => a.connect({ id: 2 }) }))` sends `UPDATE … SET "title" = $1, "views" = "posts"."user_id", "user_id" = $2 …`. The PGlite probe sent the same statement with `RETURNING`.
- **Change wanted:** one clause saying that for `update` the foreign keys its relation callbacks set are assignments of the same `UPDATE`, after the callback's values. Or say only that relation callbacks may add assignments. Keep "how the assignments are evaluated is up to the database".

### F3 — should-fix — the upgrade fragment misstates what an object that shares no field did before

**Status: closed in round 5** by `c576f42e1f6f2`. One residual over-claim in the new object sentence is filed as F5.

- **Where:** `upgrade-instructions/pending/orm-update-callback/app/instructions.md` and `…/extension/instructions.md`, section `orm-update-function-on-model-without-relations`. The first paragraph says: "`update` accepted any function and any object that shares no field with the model as its object form, and the call ran as `update({})`, changing nothing". The last paragraph has the agent tell the user "that before the upgrade it changed nothing".
- **What is wrong:**
  - **Functions:** the statement is right. A function has no own enumerable property, so `parseMutationInput` found nothing and the call ran as `update({})`.
  - **Objects:** the statement is wrong. An object with a key that is not a field went into `scalarData`, and `assertModelFieldNames` (`#update` in `collection.ts`, unchanged by the slice) threw `ORM.FIELD_UNKNOWN` through `columnOfCallerField` (`collection-contract.ts:333`). Only an object whose such keys were all `undefined` ran as `update({})`.
  - **Which objects compiled:** an object literal was already refused by the excess-property check. Only an object held in a variable, or returned from a function, compiled.
  - **Effect:** an agent following the text would tell the user that such a call changed nothing, when it failed at run time.
  - No edit follows from it, so it cannot change what a call writes. That is why this is should-fix, not must-fix.
- **Change wanted, in both audience copies:**
  - Split the two forms: a function ran as `update({})` and changed nothing; an object held in a variable, with a key that is not a field of the model, compiled and failed at run time with `ORM.FIELD_UNKNOWN`, and now does not compile.
  - Make the report sentence match each form.
  - Keep "do not edit, report and ask".

### F4 — low — the function detection fires on every Mongo ORM `update` callback

**Status: closed in round 5** by `c576f42e1f6f2`.

- **Where:** the same two files, `detection.matches` of `orm-update-function-on-model-without-relations`: `'\.update\(\s*(?:async\s+)?(?:\([^()]*\)|[\w$]+)\s*=>'`.
- **What is wrong:** the Mongo ORM's `update` takes `(u) => [ …operators ]`, and the pattern matches every such call. The skill asks a predicate to be tested against the nearest false positive.
- **Evidence:** run over the repository's tracked `*.ts, *.tsx, *.mts, *.cts` files as the upgrade flow runs it (`new RegExp(pattern)`, whole file, no flags), the pattern hits 29 files.
  - Mongo ORM: `examples/retail-store/src/data/carts.ts:31` and `orders.ts:40` (an example app), 8 test files under `packages/2-mongo-family/5-query-builders/orm/test/`, 6 under `test/integration/test/mongo/`, and the 2 composite ports under `test/integration/test/ports/prisma/functional/`.
  - SQL query builder (not the ORM): `packages/2-sql-family/4-lanes/sql-builder/test/runtime/*.test.ts`, `test/integration/test/sql-builder/playground/mutations.test-d.ts`, the `client-takes-contract-value` migration fixtures.
  - The rest are the SQL ORM callback tests this project added, on models with relations, and the upgrade detection test.
  - The other patterns hit nothing in the tree. At `7203ec41c55a4`, `Parameters<[^>]*update[^>]*>\[0\]\[` hits the four port-test lines (1, 1, 2), and it does not hit `Parameters<typeof users.update>[0]` in `nested-mutations.test.ts`, which keeps compiling.
- **Change wanted:** exclude the array form, for example by not matching when `=>` is followed by `\s*\[`. Test it against `carts.ts` and against a true positive such as `.update(() => ({ name: 'x' }))`. The SQL builder's form cannot be told apart by text. The body may say that the agent checks the call is on an ORM collection of a model without relations before it reports.

### F5 — low — the fragment says every held object with a key that is not a field no longer compiles

**Status: closed in round 6** by `7b2f40e1bcc03` (both copies, summary and body: "with no field of the model and a key that is not a field").

- **Where:** `upgrade-instructions/pending/orm-update-callback/app/instructions.md` and `…/extension/instructions.md`, change `orm-update-function-on-model-without-relations`: the `summary` ("An object held in a variable with a key that is not a field compiled and failed with `ORM.FIELD_UNKNOWN`; it no longer compiles") and the body's second bullet ("An object held in a variable, with a key that is not a field of the model, … Now it does not compile").
- **What is wrong:** only an object that has no field of the model stops compiling. An object held in a variable that has a field of the model beside a key that is not one shares a property with the model's type, so TypeScript accepts it now as it did before. It compiled before and compiles now, and fails at run time with `ORM.FIELD_UNKNOWN` both times.
  - The agent finds these calls by the new type error. So the report sentence it gives the user is right for every call it finds, and no edit follows.
  - The two sentences only over-claim what changed.
- **Evidence:** scratch type test on `Collection<TestContract, 'Comment'>` at HEAD (deleted):
  - `const held = { body: 'x', nope: 1 }; comments.where({ id: 1 }).update(held)` compiles;
  - `const held = { nope: 1 }; …update(held)` is refused (TS2345).
- **Change wanted:** in both sentences of both copies, say "with no field of the model" (or "whose keys are none of the model's fields") instead of "with a key that is not a field".

### F6 — low — no test pins that a list field still takes a list expression

**Status: closed in round 10** by `44724d63ab777`.

- **Where:** `packages/3-extensions/sql-orm-client/src/types.ts`, `ScalarUpdateValues` (the conditional on `ModelFieldDef` added in `78623fc9107aa`), and `test/update-callback.types.test-d.ts`, test "takes a plain array and another list field for a list field".
- **What is wrong:** the conditional gives a list field `unknown` and any other field `{ many?: never }`. The spec's edge-case row says "List fields accept what they accepted before". No test fails if the list branch is wrong:
  - The positive test returns `['a']` (the plain-value branch) and `t.labels` (an accessor field, whose `returnType` has no `many`). Both pass `{ many?: never }` too.
- **Evidence:** scratch edit, file restored from a copy (`git status` clean afterwards). The conditional was made `{ many?: never }` for both branches; `pnpm test test/update-callback.types.test-d.ts test/update-all-callback.types.test-d.ts` then passes all 45 tests.
  - A scratch type test (deleted) shows the branch works today: on the soft-delete `Tag`, `update(() => ({ labels: textList }))` and `update(() => ({ notes: textList }))` compile (`notes` has nullable elements); `update(() => ({ name: textList }))` is refused.
- **Change wanted:** add `labels: textList` (or `notes: textList`) to the positive test, or one test of its own, so that the list branch is pinned. Alternatively, drop the conditional and refuse `many: true` for every field, and change the spec row; the implementer's own reading is that nothing in an ORM callback can produce a list expression.

### F7 — low — no run-time test of an expression in the object form

**Status: closed in round 12** by `a7a67a38518ec` (`describe` "updateFirst with an expression in the object form"; both tests fail when `#updateData` drops expressions from an object).

- **Where:** `packages/3-extensions/sql-orm-client/test/update-callback.test.ts` (and slice 4's `update-all-callback.test.ts`); the claim it would pin is README line 189 ("in the callback or the object form") and lines 428-429.
- **What is wrong:** the operator's request 3 asked for a test that passes an expression through the object form without a cast, "if one can be obtained outside a callback". The implementer reported that none can be, apart from the tsquery builders. For an application that is true in practice: `param` returns a `ParamRef`, which is not an expression; `fullTextDocument` is not one; only `toTsquery` and its siblings from the Postgres `full-text` entry are, for a field of codec `pg/tsquery@1`, which no fixture has. But a test does not need an application's source of expressions: an object literal with `returnType` and `buildAst` compiles in the object form of all three methods without a cast, as `callback-tools.edge-cases.test.ts:62-68` builds one already.
- **Evidence:** scratch `test/zz-review-r11.test.ts` (deleted; copy in `wip/r11/`), package typecheck clean with it, 5 of 5 passed on the mock runtime:
  - `updateFirst({ title: 'Draft', views: { returnType: { codecId: 'pg/int4@1', nullable: false }, buildAst: () => ColumnRef.of('posts', 'user_id') } })` sends `UPDATE "public"."posts" SET "title" = $1, "views" = "posts"."user_id" WHERE "posts"."id" = $2 RETURNING …`, params `['Draft', 1]`;
  - `updateAll` and `updateAndCount` with the same value send `SET "views" = "posts"."user_id"`;
  - `updateFirst` and `updateAll` setting `id` this way without `returning` reject with `ORM.CAPABILITY_MISSING` and send no statement.
- **Why low:** the object form and the callback form share every step after `#updateData`, which returns an object unchanged, and the callback tests cover those steps. Nothing pins the object form to that path if a later change binds its values again (the design decision 10 rejected after building it).
- **Close:** add one mock-runtime test for `updateFirst`'s object form with such a literal (the SQL and the key-column refusal), or record the operator's acceptance of the gap in the spec.

### F8 — low — three README and skill statements are inexact for `updateFirst`

**Status: closed in round 12** by `7e89960f51868` (README lines 138 and 159, skill reference line 358). Found by the implementer's fact checker; checked against the code.

- **`packages/3-extensions/sql-orm-client/README.md:159`, "a to-one `connect` or `create` … a to-one `disconnect()`":** only a relation the record holds the key for adds to the record's `UPDATE`. `partitionByOwnership` (`src/relation-mutations.ts:154`) puts only cardinality `N:1` in `parentOwned`, which `addBeforeWrite` turns into key payloads and `nullColumns`. The key-holding side of a one-to-one is `N:1` in the contract (`Profile.user` in `test/fixtures/generated/contract.json`); the other side (`User.profile`, `1:1`) is child-owned, and its `connect`, `create` and `disconnect` write the other table. "Many-to-one" alone, as the fact checker proposes, leaves out the key-holding one-to-one side in the README's own vocabulary (lines 407 and 458).
- **Same sentence, "a second `UPDATE` after the first":** `updateFirstGraph` (`src/statement-graph/collection-graphs.ts:259-271`) sends no `UPDATE` of the record when the callback returns no values, no key payload is added and the model has no update default; the conditional unlink is then the only `UPDATE`.
- **README line 138 and `skills/prisma-8/references/queries-postgres.md:358`, "It runs once per call":** `updateFirst` calls the callback inside `run` of `runOrmCall`, which a middleware that answers the call skips (round 4); then it runs zero times.
- **Close, corrected sentences:**
  - README 159: "In `updateFirst`, a `connect` or `create` on a relation the record holds the key for (a many-to-one relation, or the side of a one-to-one relation that holds the key) adds the foreign key it sets to the same `UPDATE`, after the update defaults; a `disconnect()` without criteria on such a relation adds its `null` before them; and a `disconnect` with criteria sets the foreign key in a separate `UPDATE`, after the record's own `UPDATE` when one is sent."
  - README 138: "It runs at most once per call, not once per row (`updateFirst` does not call it when a middleware answers the call), and …"; the skill sentence the same way, or "It runs once per call, not per row, unless a middleware answers an `updateFirst` call".

### F9 — should-fix — the upgrade fragment misstates how a changed call is found, and two examples

**Status: closed in round 12** by `7e89960f51868` (all four corrections in both copies, and a third detection pattern). Both copies, `upgrade-instructions/pending/orm-update-callback/{app,extension}/instructions.md`.

- **Line 59, "a function passed by name, and an object held in a variable, are found by the new type error or by reading each `updateFirst` call":** a function passed by name whose result type-checks compiles now and compiled before. Probe at HEAD on `Comment`: `const fn = () => ({ body: 'x' }); comment.updateFirst(fn)` compiles; on `main` it compiled too and ran as `update({})`. The type error never names it, so an agent that takes the first of the two ways misses exactly the call that now writes where it wrote nothing, which the section asks it to report. That is why this is should-fix.
- **Line 56, "A function, such as `updateFirst(() => 5)`, … Now … the values it returns are written":** `() => 5` no longer compiles (probe and the type test "refuses a callback that returns no object"); the example names the one kind of function the "Now" sentence does not describe.
- **Line 5, "`updateFirst<Values>(...)`":** the first type parameter is `Self extends HasWhere`. On `main`, `matching.updateFirst<{ title: string }>(…)` was TS2344 already; `matching.updateFirst<typeof matching>(…)` compiled, and is TS2558 now.
- **Lines 12 and 50 (`orm-update-first-parameter-field`), "Write `MutationUpdateInput<Contract, 'Post'>['comments']`":** right for a relation field, but the detection also matches a scalar field (`[0]['title']`), and `MutationUpdateInput<…>['title']` now includes `Expression`, so the rewrite does not name the type the parameter's field had. `ScalarUpdateInput<Contract, 'Post'>['title']` does.
- **Close, corrected sentences (both copies):**
  - 59: "The detection finds a function written inline in the call. An object held in a variable is found by the new type error. A function passed by name is found by the type error only when its result does not type-check; otherwise only by reading each `updateFirst` call on a model without relations." Optionally add a pattern such as `'\.update(?:First)?\(\s*[\w$.]+\s*\)'`, as #31339's fragment does.
  - 56: "A function, such as `updateFirst(() => ({ body: 'x' }))`, ran as `updateFirst({})` … Now it is the callback form: its result is type-checked, and the values it returns are written. A function whose result is not an object of the model's fields, such as `() => 5`, no longer compiles."
  - 5: "such as `updateFirst<typeof posts>(...)`".
  - 50 (and the summary at 12): add "For a scalar field, write `ScalarUpdateInput<Contract, 'Post'>['title']`, which has the type the parameter's field had; `MutationUpdateInput<…>['title']` now also includes `Expression`."

### F10 — low — a test file's header says `MutationUpdateInput` carries plain values

**Status: closed in round 12** by `7e89960f51868`.

- **Where:** `packages/3-extensions/sql-orm-client/test/codec-async.types.test-d.ts:9`, "Write surfaces: `CreateInput`, `MutationUpdateInput`, … carry plain `T` for field positions."
- **What is wrong:** a scalar field of `MutationUpdateInput` is now `T | Expression<…>`; the file's tests read it through `PlainValues`, which strips the expression. The header's point (no `Promise<T>`) still holds; its wording no longer does.
- **Close:** "carry plain `T`, never `Promise<T>`, for field positions; `MutationUpdateInput` also takes an expression, which `PlainValues` removes before the assertions", or drop `MutationUpdateInput` from that list.

## Round notes

### Round 1 (dispatch 1)

**Scope checked.** `git diff 7203ec41c55a4 HEAD -- . ':!projects'`: 8 files, 388 insertions, 18 deletions (406 lines, the implementer's figure). The source changes are the ones the slice spec names: the `update` signature and implementation signature, `#update` resolving `data` through `#updateData`, `#updateData` accepting `MutationUpdateInput`, the private `ScalarValueFields`, `MutationUpdateValues` (exported), `ExactMutationUpdateValues` (not exported). `ScalarUpdateValues` and `ExactUpdateValues` keep their names, parameters and meaning. `updateFirstGraph`, `nested-mutations.ts` and `relation-mutator.ts` are untouched. The four port-test lines are the only change to existing tests. Nothing outside the dispatch's focus.

**Run-time path read.** The returned object follows the object form's path: `parseMutationInput` separates relation callbacks, `updateFirstGraph` → `mappedUpdateRow` (refuses the discriminator) → `addBeforeWrite` → `withUpdateDefaults` → `updateAst`, which emits `value.buildAst()` for an expression and the parameter otherwise. `applyMutationDefaults` (framework) reads only the keys of the values it is given, so an expression never reaches a default generator. Without `RETURNING`, `Update.#run` copies only `param-ref` assignments into a row it gives back (`valuesOf`), and `Update.checkIfCanRun` refuses a read column set by an expression; `rejectForeignKeyWithRelationMutation` refuses a foreign key set beside a callback on its relation. No path found where an expression is bound, compared, copied into a returned row or passed to a default generator.

**Tests run.**
- `pnpm test test/update-callback.test.ts test/update-callback.types.test-d.ts` (in `packages/3-extensions/sql-orm-client`): 20 passed, no type errors.
- `pnpm --filter @internal/sql-orm-client lint`: no errors (15 infos), after the scratch files were removed.

**Probe: removing the run-time change.** Scratch edit `>(this.#updateData(data));` → `>(data);` in `#update`, then `pnpm test test/update-callback.test.ts`: 7 of 8 tests fail; "with an empty object sends and returns what update({}) does" passes, because a function given to `parseMutationInput` has no entries and so behaves as `update({})`. File restored with `git checkout`, confirmed by `git status`.

**Probe: removing type checks.** In `ScalarValueFields`, `codecId: FieldCodecId<…>` → `codecId: string`: only "refuses a column of another codec" fails (unused `@ts-expect-error`). `nullable: FieldNullable<…> extends true ? boolean : false` → `nullable: boolean`: only "refuses a nullable expression for a non-null field" fails. Restored both times. The other five negative tests were not re-run with their check removed; the implementer reports `TS2578` for each.

**Probe: types (scratch `test/zz-review-probe.types.test-d.ts`, deleted).** Besides F1:
- Refused, as wanted: the discriminator as a plain value and as `t.type`; a variant's own field as a plain value on `variant('feature')` (the object form refuses it too); `null` for a non-null field; an unknown key beside a spread of a `MutationUpdateInput`; a union return whose one branch has an unknown key; a relation callback that returns a number; a mistake inside a relation callback (reported inside it); a nested `create` on `User.roles`, whose junction has a required column, and on the shadow namespace's `ShadowUser.roles`, as the object form refuses both.
- Accepted, as wanted: a spread of a `MutationUpdateInput`; a value returned from a helper typed `MutationUpdateValues`; a return type annotated `MutationUpdateValues`; `Parameters<typeof users.update>[0]` passed back to `update`; on `variant('feature')`, `{ title: t.title, projectId: t.priority }`, with the same return type as the object form; a relation callback on a variant collection; a model in a non-default namespace (`orm<ScopeContract>().scope.Audit`), whose model and tools have the `'scope'` namespace id; a relation callback in the `shadow` namespace.
- `{ title: undefined }`, `{ title: string | undefined }` and `{ comments: undefined }` are refused in the callback, as in the object form and in `updateAll`'s callback (`exactOptionalPropertyTypes`). Consistent; not a finding.

**Probe: hostile plain values on PGlite and SQLite** (scratch `test/integration/test/sql-orm-client/zz-review-probe.test.ts`, run with `pnpm test test/sql-orm-client/zz-review-probe.test.ts` from `test/integration`, deleted with its snapshot). 2 passed. Snapshot contents:
- PGlite, `"x'); DROP TABLE posts; --"` alone: `UPDATE "public"."posts" SET "title" = $1 WHERE "posts"."id" = $2 RETURNING …`, params `['x\'); DROP TABLE posts; --', 1]`.
- PGlite, `'"posts"."views"'` beside `fns.raw\`${p.views} + 1\``: `SET "title" = $1, "views" = "posts"."views" + 1`, the string a parameter, stored `views` 20 → 21.
- PGlite, the hostile string beside `views: p.userId` and `author: (a) => a.connect({ id: 2 })` (writes before the update): `SELECT` of the key, `SELECT` of user 2, `UPDATE … SET "title" = $1, "views" = "posts"."user_id", "user_id" = $2 WHERE "posts"."id" = $3 RETURNING …`; stored `views` = 1 (the old `user_id`), `user_id` = 2.
- PGlite, `'"posts"."views"'` beside `email: u.name` and `posts: (ps) => ps.create([{ id: 10, title: <hostile>, views: 0 }])` (writes after): `UPDATE "public"."users" SET "name" = $1, "email" = "users"."name" … RETURNING …`, then `INSERT INTO "public"."posts" … VALUES ($1, $2, $3, $4)` with the hostile title a parameter.
- Stored rows hold the strings verbatim; `posts` and `users` still exist.
- SQLite, `"x'); DROP TABLE users; --"` alone and `'"users"."email"'` beside `email: u.name`: `UPDATE "users" SET "name" = ?1 …` and `UPDATE "users" SET "name" = ?1, "email" = "users"."name" …`, the strings in params; stored verbatim; `sqlite_master` still lists `users`.

**Probe: paths on the mock runtime** (scratch `packages/3-extensions/sql-orm-client/test/zz-review-probe.test.ts`, deleted with its snapshot; 6 passed):
- Without `RETURNING`, the hostile string with `views: p.userId` and an N:1 `connect`: `SELECT` key, `SELECT` user, `UPDATE … SET "title" = $1, "views" = "posts"."user_id", "user_id" = $2 WHERE (… = $3 AND … = $4)`, `SELECT` row by key.
- Without `RETURNING`, the hostile string with `email: u.name` and a 1:N `create`: `SELECT` key, `UPDATE … SET "name" = $1, "email" = "users"."name"`, `INSERT` with parent key 1 as a parameter, `SELECT` row by key.
- With `RETURNING` and `include('author')`: `UPDATE … SET "title" = $1, "views" = "posts"."views" + 1 … RETURNING "posts"."id"`, then the read with the include.
- Without `RETURNING` and `include('author')`: `SELECT` key, `UPDATE`, read with the include.
- Without `RETURNING`, the key set by a plain value (`id: 7`) beside an expression: `UPDATE … SET "id" = $1, "name" = $2, "email" = "users"."name"`, read back by `id = 7`. A plain key is read back by its parameter value, as in the object form.
- `variant('feature')` with `{ title: <hostile>, projectId: t.priority }`: `UPDATE "public"."tasks" SET "title" = $1, "project_id" = "features"."priority" WHERE …`. The `features` table is not in the `UPDATE`, so a database refuses it; this is the spec's "reads a field in a variant's own table" row, left to slice 7.
- In every case the plain values are parameters and the expressions are SQL.

**Test quality.**
- The unit tests assert whole statement lists and whole returned rows with an explicit `select`. Each, apart from the empty-object test, fails without the run-time change. The type tests compare against the object form's types, and the negative tests each have one `@ts-expect-error`.
- Trimming, if lines are needed: "sets the update defaults after the returned values" (21 lines) goes through the same `updateFirstGraph` → `withUpdateDefaults` path as the object form's update-default tests, and covers only the spec's edge-case row. The empty-object test (14 lines) is in the plan's list but does not depend on the callback running. Dropping either loses no behaviour that another test of this dispatch checks. The budget does not need it: 406 now, plus estimates of 170 and 100, plus the F1 fix, stays well under 1,000.

**For the orchestrator.**
1. The spike measured the type rows of the edge-case table on models with relations only. On a model without relations the callback is not checked (F1). This matters for dispatch 2: the SQLite harness `User` in `unique-key-writes-sqlite.test.ts` has no relation, and the MySQL live-test models may not either, so tests there would compile even with a wrong return value until F1 is fixed.
2. The JSDoc of `update` (and of `updateAll`, since slice 4) names only the object form and its relation callbacks; a reader of the hover text does not learn the callback form. Dispatch 3 lists the README and the skill reference only. Consider adding the two JSDoc blocks to dispatch 3.
3. `MutationUpdateInput` is unchanged, so before this slice the object form already accepted any function as `update`'s argument for a model without relations. Read from the code, not run on the base: `parseMutationInput` found no entries in it, and the call ran as `update({})`. The fix for F1 also closes that.

**Verdict:** ANOTHER ROUND NEEDED (F1).

### Round 2 (dispatch 1)

**Checked.**
- `git show 1a631b0404789`: `types.ts` +10/−2 (the private `UpdateRelationFields`, used in `MutationUpdateInput` and `MutationUpdateValues`; `RelationMutationFields` and every create input untouched). `update-callback.types.test-d.ts` +37/−1: the `Mutator` helper rewritten with `infer`, and a new `describe` on `Collection<TestContract, 'Comment'>` with one positive and four negative tests.
- The amended spec (`e4acbcd81296f`): the "For a model without relations" paragraph, the edge-case row, the new done condition and the new "API changes" line. The fix matches them.
- `pnpm --filter @internal/sql-orm-client lint`: no errors. Diff against `7203ec41c55a4`: 452 changed lines.

**Probe 1: round 1 evidence, on the fix and with the fix reverted.** Scratch `test/zz-review-probe.types.test-d.ts`, run with `pnpm test test/zz-review-probe.types.test-d.ts` in the package. To revert, the two uses of `UpdateRelationFields<TContract, ModelName, NsId>` became `RelationMutationFields<TContract, ModelName, 'update', NsId>` again in a scratch edit; restored with `git checkout`. Results with the fix in place:
- Refused: `Tag` `update(() => ({ nope: 1 }))`, `update(() => ({ name: 1 }))`, `update(() => 5)`; `Comment` `update(() => ({ nope: 1 }))`; `Comment` `update(fn)` with `fn: () => number`; the `scope` namespace's `Audit` (a non-default namespace) `update(() => ({ title: 'x' }))`, `({ nope: 1 })`, `({ message: 1 })`.
- With the fix reverted, all of these compile, as in round 1.
- `expectTypeOf<() => number>().not.toExtend<…>()` holds for `MutationUpdateInput<TestContract, 'Tag'>` and `MutationUpdateValues<TestContract, 'Tag'>` with the fix, and fails with it reverted.
- Still accepted on `Audit`: `update((a) => ({ message: a.message }))`, `update({ message: 'x' })`, `update(() => ({}))`, `update({})`.
- A variant collection of a model without relations: no fixture has one. Both polymorphic bases of the polymorphism fixture (`Task`, `User`) have relations, and a variant collection uses the base model's update types. Not probed.

**Probe 2: cost of the conditional type.**
- **Create inputs.** `RelationMutationFields` is unchanged, and the create types use it directly. On the fix, `MutationCreateInput<TestContract, 'Tag'>` equals `NestedCreateInput<TestContract, 'Tag'> & Partial<{}>`, the same type as before.
- **A model whose only relation is cross-space.** Synthetic contract with a `Profile` whose `relations` are `{ user: never }`. `keyof MutationUpdateInput<…, 'Profile'>` is `'id' | 'bio'`. A function is not assignable to it with the fix, and is assignable with the fix reverted. It behaves as a model without relations.
- **Generic model parameter `M`.** The same eight generic uses were compiled on the fix and with the fix reverted:

  | Use | Base | Fix |
  |---|---|---|
  | `collection.update(data)`, `data: MutationUpdateInput<TestContract, M>`, `M` over models with and without relations | compiles | compiles |
  | the same with `M` over models without relations only | compiles | compiles |
  | `collection.update({ ...data })` | compiles | compiles |
  | `collection.update(() => data)` | compiles | compiles |
  | `data[key]` with `K extends keyof MutationUpdateInput<TestContract, M>` | compiles | compiles |
  | `data` returned as `Readonly<Record<string, unknown>>` | compiles | compiles |
  | `data.comments` / `data.id` (dot access) | error ("comes from an index signature") | same error |
  | `Parameters<NonNullable<MutationUpdateInput<TestContract, M, 'public'>[R]>>[0]` with `R extends keyof …` | compiles | **TS2344**: does not satisfy `(...args: any) => any` |

  The one generic use that stops compiling is the implementer's `Mutator` case. For a generic `M` the conditional is deferred, so the constraint of `…[R]` is no longer a function type. The `infer` form (`… extends (mutator: infer P) => unknown ? P : never`) works on both. The spec's edge-case row "a generic helper that passes `MutationUpdateInput<Contract, M>` to `update` keeps compiling" holds. The repo-wide typecheck (implementer: 0 `error TS`) shows no other in-repo user of the pattern. A conditional is unavoidable here: no non-conditional type over `RelationNames` gives anything but `{}` for an empty key set. Not a finding; see "for the orchestrator".

**Probe 3: the new tests.**
- With the fix reverted, `pnpm test test/update-callback.types.test-d.ts` fails exactly the four new negative tests ("refuses an unknown key", "refuses a wrong plain value", "refuses a column of another codec", "refuses a callback that returns no object", each an unused `@ts-expect-error`), and nothing else. The positive test passes either way. It pins the return type, which the object-form branch also gave.
- With the fix in place and the codec check removed from `ScalarValueFields` (`codecId: string`), only the first `describe`'s "refuses a column of another codec" (`twoEnums`, line 111) fails. The `Comment` test of the same name still errors, because `c.postId` (input `number`) also fails the input-type check against `body` (input `string`). It fails when the F1 fix is reverted, which is what the new done condition asks. It does not isolate the codec check, which the `twoEnums` test already covers. Not redundant against the spec's list, which names the three cases; not a finding.
- None of the four is a duplicate of another: each returns a different shape (unknown key, wrong plain value, a column, a non-object).
- Files restored; `git status --short` shows only `code-review.md`.

**For the orchestrator.**
1. The amended "API changes" line names only models without relations. On a model with relations nothing changed; the spec text is right there. But generic code that applies `Parameters<…>` to `MutationUpdateInput<Contract, M>[R]` for a type parameter `M` now fails with TS2344, and needs the `infer` form, as the implementer's own test helper did. This is an exported type. Consider adding it to the "API changes" line and to dispatch 3's upgrade-instructions fragment.
2. Round 1 items 2 (JSDoc of `update` and `updateAll`) and 3 (the object form's old acceptance of a function, now named in "API changes") stand; item 1 is resolved by the fix.

**Verdict for dispatch 1:** SATISFIED. F1 is closed, and no new finding.

### Round 3 (dispatch 2)

**Scope.** `git show 7e5b16a17c641 3687ff75b5c95`, tests only:
- `test/integration/test/sql-orm-client/update-callback.test.ts`: two PGlite tests.
- `unique-key-writes-sqlite.test.ts`: one SQLite test.
- `packages/3-targets/mysql/3-live-tests/test/suites/orm-writes.ts`: two tests, run on MySQL and MariaDB.

No source change. 183 insertions and 1 deletion against `ac8d6e91a5a7e`, and 636 changed lines for the slice at `3687ff75b5c95`. The uncommitted dispatch 3 files in the worktree were not reviewed.

**Runs.**
- From `test/integration`: `pnpm test test/sql-orm-client/update-callback.test.ts test/sql-orm-client/unique-key-writes-sqlite.test.ts`. 2 files and 9 tests passed: 3 in `update-callback.test.ts`, 6 in the SQLite file.
- From `packages/3-targets/mysql/3-live-tests`, with the given `MYSQL_URL` and `MARIADB_URL`: `pnpm test test/mysql/orm-writes.live.test.ts test/mariadb/orm-writes.live.test.ts`. 2 files and 38 tests passed. A second run with `-t callback --reporter=verbose` showed the callback tests running on both servers and the rest skipped. I did not re-run the whole live package; the implementer reports 184 tests.

**Done conditions.**
- **Four databases, returned row, one `UPDATE`.** Each of the PGlite, SQLite and MySQL/MariaDB tests calls `select(…)` before `update`. Each asserts the returned row whole, the full list of statements, and the stored rows of the table.
  - PGlite and SQLite send one `UPDATE … RETURNING`, and PGlite's params are `[literal('Edited'), literal(1)]`.
  - MySQL and MariaDB send `SELECT` of the key, the one `UPDATE` with the three assignments, then `SELECT` of the row by key. These are the three rows of the spec's table "What the call sends".
  - The SQLite test also sets the key column by `fns.raw` and gets the new key (11) back through `RETURNING`.
- **Relation callback beside an expression on Postgres.** `name: u.email` beside `posts.create([…])`: `UPDATE … SET "name" = "users"."email" … RETURNING …`, then the `INSERT` with the parent key as a parameter. The stored `users` and `posts` rows are asserted.
- **MySQL refusal.** `id: fns.raw\`${note.id} + 10\``: the rejection has `code: 'ORM.CAPABILITY_MISSING'`, `sent` is `[]`, and the stored rows are unchanged.

**What makes each test fail.**
- **PGlite, plain value + column + raw SQL:**
  - The callback not run: `update` becomes `update({})`, one `SELECT` and the row unchanged.
  - An expression bound as a parameter: the SQL loses `"posts"."views"`, and params gain an object.
  - A plain value rendered inline: params lose `'Edited'`.
  - A change to the statements sent: the `sent` assertion fails.
- **PGlite, relation callback:**
  - Relation callbacks dropped from the returned object, or routed through a scalar-only path: no `INSERT`, no stored post.
  - The column copy bound as a parameter, or the callback not run: SQL or stored `name` differ.
- **SQLite:** the same three changes as the first PGlite test. The plain value shows as `?1` in the asserted SQL.
- **MySQL/MariaDB update:**
  - The callback not run: only a `SELECT`.
  - An expression bound: `\`summary\` = \`Note\`.\`body\`` and `+ 10` vanish from the SQL.
  - A change to the three-statement path: `sent` differs.
  - The assignments are ordered `summary = body` before `body = ?`. Both servers evaluate `SET` left to right with already-assigned values, so `summary` is `'a'` on both. A reorder of the assignments would change the asserted SQL first.
- **MySQL/MariaDB refusal:**
  - The key-column check removed from `Update.checkIfCanRun` (`statement-graph/update.ts:63-86`): the `SELECT` and `UPDATE` are sent and the row changes.
  - The callback not run: no rejection.
  - The expression bound as a parameter: the assignment is a `param-ref`, the check does not fire, and statements are sent.
  - **Could the same code come from another check?** I read the other `ORM.CAPABILITY_MISSING` sources:
    - inserts: `written-keys.ts` `generatedKeyColumn`, `own-values.ts`
    - the upsert conflict target: `collection-graphs.ts:579`
    - prepared reads with includes: `include-strategy.ts`
    - the capability asserts of `collection-contract.ts`: returning-only methods, `onConflict` skip, `distinctOn`, lock
  - None is on the path of `where({ id }).update(callback)` without includes, and the update test above runs the same model and filter on the same servers without a refusal. The assertion pins only the code, not the message that names key column `"id"`. That is the same as slice 4's neighbouring `updateAll` test (line 445) and the dispatch 1 unit test. Today no other check can produce it on this path; not a finding.

**Comparison with neighbours.**
- Each new test is built like its slice 4 neighbour, with the same assertions:
  - PGlite: SQL with params, and stored rows from raw SQL.
  - SQLite: SQL strings and `everyUser`.
  - Live: the recorder, and `stored` read through the ORM.
- The live update test reads `stored` with `orderBy(…).all()` and no `select`, as slice 4's test at line 421 does. The model has exactly the four asserted fields.
- No assertion is weaker than its neighbour's. No test repeats another in this slice: the PGlite tests are the database runs of the dispatch 1 mock tests, which the done conditions ask for. Test names have no "should" and do not mention `SET` evaluation order.

**For the orchestrator.** None new. Round 2's items stand for dispatch 3: the TS2344 note in "API changes" and the upgrade fragment, and the JSDoc of `update` and `updateAll`.

**Verdict for dispatch 2:** SATISFIED. No findings.

### Round 4 (dispatch 3 and slice)

**Scope.** `git show 61c228e90f949 0f9f59e2a3c28 ae84d0f9887b4`:
- the README and skill reference;
- the upgrade fragment `upgrade-instructions/pending/orm-update-callback/` (`app`, `extension`);
- `api.txt` and `api-breaks.json` of `@prisma/orm-family-sql`.

No integration tests, builds or repo-wide typecheck were run in this round.

**Checks run (they read files only).**
- `pnpm api:check`: "all 21 lists match the build".
- `pnpm lint:skills`: all passed.
- `pnpm lint:doc-links`: exit 0.
- `pnpm check:upgrade-coverage --mode pr --prev 7203ec41c55a4 --head HEAD`: exit 0.

**README and skill reference, sentence by sentence.** Each sentence was checked against the code and against the tests and probes of rounds 1 to 3.
- "Functions and indexes in callbacks" now names `update`. `#updateData` passes `#callbackTools(tables)` to the callback, the same tools `updateAll` gets. True.
- "`update`, `updateAll` and `updateAndCount` take either an object … or a callback": true. "receives the same two arguments as a `where` callback", "runs once per call", "one `UPDATE`; the other statements … the same as for the object form": true for `update` (`#update` → `parseMutationInput` → `updateFirstGraph`; round 1 probes, round 3 tests).
- "The callback runs before any statement is sent": true for all three. "`updateAll` and `updateAndCount` call it when the method is called …": unchanged from slice 4. "`update` calls it inside its call, and an error thrown inside it rejects the promise": true (`runOrmCall` in `orm-call.ts:124-142`; unit test "rejects with the error its callback throws, and sends no statement").
- "When it returns no values, no `UPDATE` is sent: `updateAll` … `updateAndCount` …": still correct for the two after the merge, and the `update` case is the next paragraph. "`upsert` and the nested writes of a relation take the object form only": true; `relation-mutator.ts` was not changed.
- New paragraph:
  - "returns … the updated row, or `null` when no row matches": by code, the same `consumeFirstRow` as the object form. Not run by a test of this slice, as the implementer said.
  - "relation callbacks beside the values … run after the callback has returned, and the nested writes inside them take the object form": true (`parseMutationInput` calls them after `#updateData`).
  - "When the callback returns no values and no relation callback, `update` behaves as `update({})`: it sends no `UPDATE` and returns the matching row unchanged": true (unit test; `updateFirstGraph`'s `bare` path, which adds no update default).
- The example is the PGlite test's call (`name: u.email`, `posts.create([{ id: 10, title: 'First', views: 0 }])`) on the test contract's `User`. It compiles there (the type test "gives a relation callback the mutator of the object form" and the integration test), and sends the `UPDATE`, then the `INSERT`, as the text says.
- "The assignments are sent in the order the callback returns them, followed by the model's update defaults": now covers `update`, and is incomplete for its relation callbacks (F2).
- Type-error bullets: "neither a scalar field nor a relation", "in `updateAll` and `updateAndCount`, a relation, whatever its value", "in `update`, a relation set to a value that is not a callback": true (type tests of both slices). The other bullets (`count()`, an operation as a method, the discriminator with `ORM.FIELD_IMMUTABLE`) hold for `update`. Its scalar values use the same `ScalarValueFields`, and `updateFirstGraph` → `mappedUpdateRow` refuses the discriminator.
- Key-column paragraph: "`update` and `updateAll` refuse … with `ORM.CAPABILITY_MISSING`, and send no statement": true for `update` (unit test, live tests on MySQL and MariaDB). The definition of a key column matches `Update.checkIfCanRun`, which refuses only a column the read-back reads. The "Writes without `RETURNING`" bullet for `update` agrees.
- The variant paragraph holds for `update` (round 1 probes: a variant's own field as a plain value is refused; a value read from the variant's table compiles and the `UPDATE` names `"features"`, which the database refuses).
- No sentence of the README contradicts another. A search of the tracked Markdown outside `projects/` finds no other "object form only" or "only `updateAll`" sentence that leaves out `update`.
- The skill reference's two changed sentences are true. "The values returned to `update` may sit beside relation callbacks" and "`upsert` and the nested writes inside a relation callback take the object form only" agree with the README.

**Upgrade fragment.**
- **`orm-update-one-type-argument`:** removing an explicit type argument changes no run-time behaviour. `\\.update<` hits nothing in the tree.
- **`orm-update-first-parameter-field`:** a rewrite between two names of the same type, so types only.
  - At `7203ec41c55a4` the first pattern hits all four port-test lines and not `Parameters<typeof users.update>[0]`, which keeps compiling.
  - The second pattern hits nothing in the tree. It would also match a concrete `M`, where the `infer` rewrite is an equivalent type.
- **`orm-update-function-on-model-without-relations`:**
  - It tells the agent not to edit, to report and to ask, and it says that a call which no longer compiles must not be made to compile. No instruction can change what a call writes.
  - The claim "ran as `update({})`, changing nothing" is right for a function and wrong for an object with a key that is not a field (F3).
  - The detection over-reports on Mongo ORM callbacks (F4).
  - The two forms it says it cannot detect, a function passed by name and an object, are stated.

**API record.**
- `api.txt` lists everything the slice changed in the published surface:
  - `update`'s signature;
  - `MutationUpdateInput` with `UpdateRelationFields`;
  - the new `MutationUpdateValues`;
  - `ScalarUpdateValues` through `ScalarValueFields`;
  - the not-exported `ExactMutationUpdateValues`, `ScalarValueFields` and `UpdateRelationFields`.
- The two `Collection` records now name `update` beside `updateAll` and `updateAndCount` and state the second type parameter. That is true.
- The `orm` value record only gets a new fingerprint, and its reason does not mention `update`. The reason was already a list of the earlier causes of the same fingerprint. Not a finding.
- The slice spec's "API changes" names all four changes, including the generic `Parameters<…>` case added after round 2.
- **Whether `api:compat` needs a record for the narrower `MutationUpdateInput`:** it cannot be told by reading. The guide (`docs/Public API Compatibility.md`, "not compared") says a type parameter without a default is filled with `never`, and a type that then evaluates to `never` is "not compared". `MutationUpdateInput<never, never>` goes through `ClosedWhenEmpty`, `DefaultModelInputRow` and `RelationNames` of `never`. Whether that is `never`, an object type, or a generic alias left "undecided (structural)" depends on TypeScript's evaluation, which I did not run. No record for `MutationUpdateInput` exists in `api-breaks.json`. CI's `API compatibility` job will decide; if it reports a break, a record with the reason from "API changes" is needed.

**The intercepted call (question 4).** My reading is that this is accepted behaviour, not a defect.
- `runOrmCall` (`orm-call.ts:124-142`) starts the activity and, when `handle.intercepted` is set, returns the intercepted result without calling `run`. `update`'s callback is called inside `run` (`#update` → `#updateData`), as the spec's "Run time" section chose: "The callback runs inside the ORM call (`runOrmCall`), before the relation callbacks and before any statement or transaction".
- The object form's relation callbacks are skipped in the same way on an intercepted call, because `parseMutationInput` also runs inside `run`.
- `updateAll` and `updateAndCount` resolve their callback in the method body, before `#rowsCall` and the count call, so theirs runs even when a middleware answers.
- The difference shows only through a callback's side effects or an error it throws. A write's `contentHash` is computed from `orm-call`, the method and the model, not from the values (README "Calls are activities"), so no middleware needs the values to answer.
- The README says `update` calls the callback "inside its call" and links to the section that says a middleware can answer the call without sending a statement, so the behaviour follows from the text. A clause such as "when a middleware answers the call, the callback is not called" would make it explicit. Whether to add it is the operator's choice.

**The slice, done condition by done condition.**

| Done condition | State |
|---|---|
| A callback with a plain value, a column copy and `fns.raw` runs on Postgres, SQLite, MySQL and MariaDB, returns the row (whole, explicit `select`), one `UPDATE` | met (round 3) |
| A relation callback beside an expression runs on Postgres | met (round 3) |
| On MySQL, a key column set by an expression is refused with `ORM.CAPABILITY_MISSING` before any statement | met (round 3) |
| A negative type test for each of the seven listed rejections, failing when its check is removed | met (rounds 1 and 2) |
| On a model without relations, negative type tests for an unknown key, a wrong plain value and a column of another codec, failing when the change is reverted | met (round 2) |
| No existing type test changes, other than the four port-test lines | met. `git diff --stat 7203ec41c55a4 HEAD -- '*.test-d.ts' 'test/integration/test/ports'` lists the new `update-callback.types.test-d.ts` (175 lines) and the three port files (4 changed lines, 11 with imports). No other type test. |
| The whole integration suite passes locally on the final commit | not the reviewer's to verify |
| At most 1,000 changed lines | 765 by `git diff --shortstat 7203ec41c55a4 HEAD -- . ':!projects' ':!**/api.txt'` (733 insertions, 32 deletions); the final count is the orchestrator's |

**`projects/` references.** The long-lived files the slice added or changed hold no reference to `projects/`:
- the README;
- `queries-postgres.md`;
- both fragment files;
- `src/collection.ts`, `src/types.ts`, `src/exports/index.ts`;
- the new and changed tests.

Checked with `git grep -n "projects/"` over those paths.

**For the orchestrator.**
1. The JSDoc of `update` (and of `updateAll`) still shows only the object form. No dispatch took it, and a reader of the hover text does not learn of the callback. It is the operator's choice whether this slice adds it.
2. The intercepted-call note above, for the operator.
3. The `api:compat` outcome for `MutationUpdateInput` is known only after CI's run on the pull request.

**Verdict for dispatch 3:** ANOTHER ROUND NEEDED. F3 (should-fix) is in the upgrade fragment's text; F2 and F4 (low) are one README clause and one detection pattern.

**Verdict for the slice:** not yet SATISFIED. Everything I can verify is met apart from dispatch 3's findings: the type, unit, integration and live tests, the type-test constraint, the `projects/` check and the line budget so far. Once F2 to F4 are closed, the slice depends only on the orchestrator's whole integration run and final line count.

### Round 5 (dispatch 3 fixes and slice)

**Scope.** `git show c576f42e1f6f2 381cf89e04315`: the upgrade fragment, both audience copies; and the README. The two copies differ only in the lines they already differed in (the example type in `orm-update-first-parameter-field` and the package sentence). The F3 and F4 changes are identical in both.

**F3, sentence by sentence.**
- **A function:** "`update(() => 5)` ran as `update({})`: it read the row and changed nothing" is true. A function has no own enumerable key, so `parseMutationInput` finds nothing and `updateFirstGraph` takes the `bare` path, one `SELECT`. The implementer also ran it on the base. "Now it is the callback form: it is called, its result is type-checked, and the values it returns are written" is true. The report sentence ("changed nothing … now it writes the values the function returns, or does not compile") covers both outcomes: a callback that type-checks, and one such as `() => 5` or an `async` arrow, whose result does not type-check.
- **An object:** "compiled (an object literal was already refused) and failed at run time with `ORM.FIELD_UNKNOWN`. Now it does not compile" is true for an object that has no field of the model. The report sentence ("failed with `ORM.FIELD_UNKNOWN` … now it does not compile") is true for every object the agent finds, because it finds them by the new type error. The general statement over-claims for an object that also has a field: it compiles now as before (F5).
- No sentence leads to an edit. "A call that no longer compiles must not be changed to compile" stays. F3 is closed.

**F4.**
- The pattern is now `\.update\(\s*(?:async\s+)?(?:\([^()]*\)|[\w$]+)\s*=>(?!\s*\[)`, the same in both copies and the same as the run. Run over the tracked `*.ts, *.tsx, *.mts, *.cts` files with `new RegExp(pattern)` on the whole file, it hits 10 files:
  - 5 SQL query builder files (two `sql-builder` runtime tests, the playground `mutations.test-d.ts`, the two `client-takes-contract-value` migration fixtures);
  - 5 files of this slice.
  - No Mongo file is hit.
- On samples, it still matches:
  - an arrow whose body starts on the next line (`.update(\n  (t) =>\n    ({ … }))`);
  - a block body;
  - an `async` arrow, a bare parameter, `() =>`, a typed parameter.
- It no longer matches `(u) => [ … ]`, on one line or two.
- An SQL ORM callback that returns an array is a type error, so no ORM call that the change concerns is dropped.
- The prose now names the SQL query builder's `table.update(callback)` and tells the agent to check that a call is on an ORM collection of a model without relations before reporting it. F4 is closed.

**F2.**
- **New sentence:** "In `update`, a relation callback that sets the record's foreign key, such as a to-one `connect`, adds that assignment to the same `UPDATE`, after the update defaults."
- **By code:**
  - In `addBeforeWrite` (`statement-graph/nested-mutations.ts:282-339`), a parent-owned `connect` or `create` becomes a key payload (`keys`). `Update.execute` appends it after the statement's `SET` (`{ ...this.ast.set, ...payload }`), so it comes after the defaults.
  - An unconditional `disconnect` writes `null` into `nullColumns`. `withUpdateDefaults` (`statement-graph/storage-rows.ts`) builds `{ ...set, ...before.nullColumns }` and then adds the defaults, so that `null` comes before them.
  - A conditional `disconnect` (with criteria) and `delete` send a separate `UPDATE` or statement after the write.
- **By run.** A scratch PGlite test (`test/integration/test/sql-orm-client/zz-review-probe.test.ts`, deleted with its snapshot) used the `nested-update-defaults.test.ts` contract (`Article` with `updatedAt` `.onUpdate(gen.now())` and a `belongsTo` `author`), with `update((a) => ({ title: a.title, author: … }))`:
  - `connect({ id: 2 })`: `SET "title" = "ud_articles"."title", "updated_at" = $1, "author_id" = $2`
  - `create({ id: 3, name: 'E' })`: `SET "title" = "ud_articles"."title", "updated_at" = $1, "author_id" = $2`
  - `disconnect()`: `SET "title" = "ud_articles"."title", "author_id" = $1, "updated_at" = $2`
- **Conclusion:** the sentence is true for `connect` and to-one `create`. A `disconnect` also sets the record's foreign key, to `null`, in the same `UPDATE`, but before the update defaults. Read as the category it names, the sentence claims the wrong position for it.
- **Change wanted:** name the operations, for example "a to-one `connect` or `create` adds the foreign key it sets to the same `UPDATE`, after the update defaults; a to-one `disconnect` without criteria adds the `null` before them". Or drop the position and say only that these operations add assignments to the same `UPDATE`. F2 stays open, low.

**Nothing else new in the two commits.** The README change is one sentence. The fragment's other two changes are unchanged.

**Integration files.**
- `wip/integration-slice.log` (written 13:18, after the two fix commits at 13:15): one `vitest run` of the 12 files the amended done condition names, ending `Test Files 12 passed (12)`, `Tests 167 passed (167)`, `Type Errors no errors`, `exit 0`:
  - the nine `test/sql-orm-client/` files `update-callback`, `unique-key-writes-sqlite`, `update`, `nested-mutations`, `nested-mutations-sqlite`, `without-returning-sqlite`, `nested-update-defaults`, `nested-update-defaults-sqlite` and `nested-foreign-key-with-callback`;
  - the three edited port files.
- The open findings are documentation only and do not invalidate the run.

**Final scoreboard (amended slice spec).**

| Done condition | State |
|---|---|
| Plain value, column copy and `fns.raw` on Postgres, SQLite, MySQL and MariaDB; whole row with explicit `select`; one `UPDATE` | met |
| Relation callback beside an expression on Postgres | met |
| MySQL refusal of a key column set by an expression, before any statement | met |
| Seven negative type tests, each failing when its check is removed | met |
| On a model without relations, the three negative type tests, failing when the change is reverted | met |
| No existing type test changes other than the four port-test lines | met (unchanged since round 4; the fix commits touch no test) |
| The integration files that cover the change pass on the final commit | met at `381cf89e04315` (log above) |
| At most 1,000 changed lines | 767 at `381cf89e04315`; the final count is the orchestrator's |

**For the orchestrator.** Round 4 items 1 to 3 stand for the operator: the JSDoc of `update` and `updateAll`, the intercepted-call note, and the `api:compat` outcome on CI. F2 and F5 are one-phrase documentation fixes. Re-running the integration files is not needed for them; `pnpm check:upgrade-coverage --mode pr --prev 7203ec41c55a4 --head HEAD` and `pnpm lint:doc-links` are enough.

**Verdict for dispatch 3:** ANOTHER ROUND NEEDED. F3 and F4 are closed; F2 (narrowed) and F5 are open, both low.

**Verdict for the slice:** every done condition of the amended spec is met. The slice is SATISFIED once F2 and F5 are fixed. Both are documentation phrases, and no code or test depends on them.

### Round 6 (F2, F5, API record, rebased branch)

**Scope.** The branch is rebased onto `93238f150c4d4`. Reviewed: `7b2f40e1bcc03` (README sentence for F2, both fragment copies for F5) and `c504ab34eeaee` (regenerated `api.txt`). `origin/main` has since moved to `c65be4d0ca6a5`; all comparisons here are against the rebase base `93238f150c4d4`.

**F5: closed.** Both copies, in the summary and in the body, now say "an object held in a variable with no field of the model and a key that is not a field". That matches round 5's type probe on `Comment`: `{ nope: 1 }` held in a variable is refused; `{ body: 'x', nope: 1 }` still compiles and fails with `ORM.FIELD_UNKNOWN` as before. No other sentence in either copy still says "a key that is not a field" without the restriction.

**F2: still open, low.**
- **New sentence:** "In `update`, a relation callback that sets the record's foreign key adds that assignment to the same `UPDATE`: a to-one `connect` or `create` after the update defaults, a to-one `disconnect()`, which sets it to `null`, before them."
- **The listed cases are right:** `connect` and `create` after the defaults, and `disconnect()` before them. This matches round 5's PGlite run.
- **The leading clause is false for a to-one `disconnect` with criteria.**
  - In `addBeforeWrite` (`statement-graph/nested-mutations.ts`), `isConditionalUnlink` (criteria or a state) sends it to `addConditionalUnlink`. That is a second `UPDATE` of the record after the first, which sets the foreign key to `null` and applies the update defaults again.
  - Scratch PGlite test (`zz-review-probe.test.ts` on the `nested-update-defaults.test.ts` contract, deleted with its snapshot): `update((a) => ({ title: a.title, author: (au) => au.disconnect([{ id: 1 }]) }))` sends:
    1. `UPDATE … SET "title" = "ud_articles"."title", "updated_at" = $1 WHERE "ud_articles"."id" = $2 RETURNING …`
    2. `UPDATE … SET "author_id" = $1, "updated_at" = $2 WHERE ("ud_articles"."author_id" IN (SELECT … WHERE "ud_authors"."id" = $3) AND "ud_articles"."id" = $4)`
    3. a `SELECT` of the row.
  - A `disconnect` with an empty criteria list is skipped (`disconnectsNothing`).
  - Other cardinalities (1:N, N:M, and a 1:1 whose key is on the other row) do not set the record's own foreign key.
- **Change wanted:** limit the leading clause to the listed operations. For example: "In `update`, a to-one `connect` or `create` adds the foreign key it sets to the same `UPDATE`, after the update defaults, and a to-one `disconnect()` without criteria adds its `null` before them; a `disconnect` with criteria sets the foreign key in a second `UPDATE` after the first."

**The rebase.**
- `git range-diff 7203ec41c55a4..pre-rebase-update-callback 93238f150c4d4..HEAD`:
  - 17 commits are `=` (identical patches);
  - one is `>` (`7b2f40e1bcc03`, new);
  - one is `!` (the API commit: old `ae84d0f9887b4`, new `c504ab34eeaee`).
  - `39b19ce468939`, the round 5 record, is `=` to `0540563415e0a`.
- The new API commit changes only `api.txt`. Its seven `+` and three `-` lines are the same lines as before the rebase; the `api-breaks.json` part was dropped.
- `git diff 93238f150c4d4 HEAD -- upgrade-instructions/releases/` is empty: the fragment is still under `pending/`.
- I read the rebased README section "Updating with expressions" whole: no sentence is doubled or lost against round 4's reading, apart from F2's.
- Size: 757 changed lines against `93238f150c4d4` without `projects/` and `api.txt` (15 files, 729 insertions, 28 deletions).

**API record.** The implementer's reading is right.
- `scripts/public-api/records.mjs:161-176` sorts each record by `lastRelease` against the last release. An earlier one is "removable" and does not fail; a later one is a problem.
- The guide (`docs/Public API Compatibility.md`, "The other entries in the report") says the same: "a record made against an earlier release. It no longer applies and does not fail; delete it". The last release is now `v8.0.0-rc.26` (the tag exists; root version `8.0.0-rc.26`), and all 538 records of `orm-family-sql` on `main` carry `8.0.0-rc.25`. So none applies, and the three this slice renewed before the rebase would have been removable too.
- The guide's "Recording a break you mean" has no up-front step. The records are copied from the line the `API compatibility` job prints (`to record it: …`), after `pnpm build` and `pnpm api:update`. The guide names no way to find them without `api:compat`. Nothing is missing from the branch for this.
- **The pull request still needs:**
  - the records the CI job prints for this slice's breaks, with reasons taken from the spec's "API changes". These are likely the `Collection` type and value and the `orm` value, and possibly `MutationUpdateInput`.
  - a `## API changes` section in the description that names `@prisma/orm-family-sql` and the changed exports, for the `API changes named` job.
- Deleting the 538 removable records is `main`'s business, not this slice's.

**Gates on the rebased branch (logs read, not re-run).** All written after `c504ab34eeaee` (13:26):
- `wip/integration-r3.log` (13:32): the 12 covering files, 167 passed, exit 0;
- `wip/live-r3.log`: 18 files, 184 passed, 1 skipped, exit 0;
- `wip/orm-coverage-r3.log`: 216 files, 2483 passed, exit 0;
- `wip/typecheck-r3.log`: 0 `error TS`.

**Final scoreboard (amended slice spec), at `c504ab34eeaee`.**

| Done condition | State |
|---|---|
| Plain value, column copy and `fns.raw` on four databases; whole row with explicit `select`; one `UPDATE` | met |
| Relation callback beside an expression on Postgres | met |
| MySQL refusal of a key column set by an expression, before any statement | met |
| Seven negative type tests, each failing when its check is removed | met |
| On a model without relations, three negative type tests failing when the change is reverted | met |
| No existing type test changes other than the four port-test lines | met (re-checked against `93238f150c4d4`) |
| The integration files that cover the change pass on the final commit | met (`wip/integration-r3.log`) |
| At most 1,000 changed lines | 757; the final count is the orchestrator's |

**For the orchestrator.**
1. `origin/main` is now at `c65be4d0ca6a5`, past the rebase base. Check for conflicts again before the pull request is opened.
2. After CI's `API compatibility` job runs, add the records it prints, and name `@prisma/orm-family-sql` and the changed exports in the description's `## API changes`.
3. Round 4's items for the operator stand: the JSDoc of `update` and `updateAll`, and the intercepted-call note.

**Verdict for dispatch 3:** ANOTHER ROUND NEEDED, for F2's leading clause only (low; one sentence of the README). F5 is closed.

**Verdict for the slice:** every done condition is met at `c504ab34eeaee`. The slice is SATISFIED once F2's sentence is limited to the operations it lists. That change touches no code or test and needs no re-run beyond `pnpm lint:doc-links`.

### Round 7 (confirmation after the second rebase)

**F2: closed.**
- `1cd7615804c7e` changes one README sentence: "In `update`, a to-one `connect` or `create` adds the foreign key it sets to the same `UPDATE`, after the update defaults, a to-one `disconnect()` without criteria adds its `null` before them, and a `disconnect` with criteria sets the foreign key in a second `UPDATE` after the first."
- Each clause matches a PGlite run from round 5 or 6 and the code: the key payload in `Update.execute`; `nullColumns` in `withUpdateDefaults`; `isConditionalUnlink` → `addConditionalUnlink`.
- All findings F1 to F5 are now closed.

**The second rebase.**
- `git range-diff 93238f150c4d4..pre-rebase-2-update-callback c65be4d0ca6a5..HEAD`:
  - 19 commits are `=`;
  - one is `>` (`1cd7615804c7e`, new);
  - one is `!`: the API commit, now `1f1d813ee126a`. Its own `+`/`-` lines in `api.txt` are identical before and after (compared with `diff`). Only the surrounding context changed, because #31296 rewrote neighbouring lines such as `Equality`.
- **#31296 beside this slice:**
  - `exports/index.ts`: #31296 moved `FunctionCondition` to a re-export from `@internal/sql-relational-core/functions`. This slice's `MutationUpdateValues` export is still there; no export is lost.
  - `types.ts`: #31296 changed `Condition` and `OrmLogicalFunction`. This slice's `ScalarValueFields`, `MutationUpdateValues`, `ExactMutationUpdateValues` and `UpdateRelationFields` are unchanged.
  - README: I read "Functions and indexes in callbacks" (where #31296 rewrote the `fns` bullet into sub-bullets) and "Updating with expressions" whole. No sentence is doubled or lost.
- Size: 757 against `c65be4d0ca6a5`, without `projects/` and `api.txt`.

**Slice 1 against this slice's text.** Scratch type test `test/integration/test/sql-orm-client/zz-review-probe.test-d.ts` on #31296's own `boolean-sqlite` contract, deleted:
- `update((account, { fns }) => ({ active: fns.gt(account.id, 1), admin: fns.and(account.active, account.id.eq(1)) }))` compiles.
- `update((account) => ({ admin: account.id.eq(1) }))` and the same with `updateAll` are refused: an ORM comparison is typed `AnyExpression`, not an expression of the boolean codec.
- `update(() => ({ active: 'yes' }))` is refused.
- So these sentences stay true:
  - the skill reference's "A value is a plain value, another field of the same codec, an `fns` result of the field's codec, or `fns.raw` … A field comparison such as `p.views.gt(100)` is not a value";
  - the README's "the result of an `fns` function whose result has the field's codec";
  - the README's "These are not checked: the values of an expression that has no input type … only its codec and nullability are checked". An `fns` condition's codec and nullability are checked, as #31296's `boolean-sqlite.test-d.ts` shows for `updateAll`.
- The upgrade fragment says nothing about conditions.
- A mock-runtime probe of `updateAll` with `fns.eq(x.pinned, true)` (deleted) sent `SET "pinned" = "notes"."pinned" = $1`. The condition is rendered as SQL, not bound, because it has `buildAst`.
- **A note on a misleading fixture.** In the package's `collection-methods` fixture, `Memo.pinned` is typed `any` in `MutationUpdateValues` (a string compiles for it). There, `x.pinned.eq(true)` also compiles, and at run time its AST node is bound as a parameter (`SET "pinned" = $1` with a `BinaryExpr` in the params). That is the fixture's loose typing acting as a cast. With a typed contract the call is refused (above). Not a finding.

**Final scoreboard (amended slice spec), at `1cd7615804c7e`.**

| Done condition | State |
|---|---|
| Plain value, column copy and `fns.raw` on four databases; whole row with explicit `select`; one `UPDATE` | met |
| Relation callback beside an expression on Postgres | met |
| MySQL refusal of a key column set by an expression, before any statement | met |
| Seven negative type tests, each failing when its check is removed | met |
| On a model without relations, three negative type tests failing when the change is reverted | met |
| No existing type test changes other than the four port-test lines | met (against `c65be4d0ca6a5`) |
| The integration files that cover the change pass on the final commit | met (`wip/integration-r4.log`, 12 files, 167 passed; written after `1cd7615804c7e`) |
| At most 1,000 changed lines | met: 757 |

**For the orchestrator.**
1. Since #31296, an `fns` condition is accepted as a value for a boolean field in an `update` callback as well as in `updateAll`, by the type and at run time (rendered as SQL). No test of this slice covers it for `update`. The project plan gives conditions as values to slice 8, which should cover `update` too.
   - The rendered `SET "pinned" = "notes"."pinned" = $1` has no parentheses around the comparison. Postgres and MySQL parse the right-hand side as one expression. Slice 8's tests on each target are the place to confirm it.
2. Items for the pull request, standing from rounds 4 and 6:
   - the break records CI's `API compatibility` job prints;
   - the description's `## API changes`, naming `@prisma/orm-family-sql`;
   - the operator's choice on the JSDoc of `update` and `updateAll`;
   - the intercepted-call note.

**Verdict for dispatch 3:** SATISFIED.

**Verdict for the slice:** SATISFIED.

### Round 8 (`ScalarValueFields` removed)

**Scope.**
- `11ab1204354f1`: `ScalarValueFields` removed; `ScalarUpdateValues` back to its text on `main`; `MutationUpdateValues = ScalarUpdateValues<…> & UpdateRelationFields<…>`.
- `bebdf7add0f5e`: `api.txt`, the same three lines changed.
- `be7c16405f920`: the spec's "Types" section and edge-case row.

No test file changed. `origin/main` has moved to `2418f76c2d40d`; comparisons are against the merge base `c65be4d0ca6a5`.

**1. The same type for every fixture model.**
- **By algebra.** Before: `ClosedWhenEmpty<S & D & R>`. After: `ClosedWhenEmpty<S & D> & R`. Here S is the scalar value fields, D is `WithoutDiscriminator`, and R is `UpdateRelationFields` (`unknown` without relations).
  - When `S & D` has a key, both are `S & D & R`.
  - When `S & D` has no key and R is `unknown`, both are `Record<string, never>`.
  - They differ only when `S & D` has no key and R has one: a model with relations and no fields of its own. The new type then refuses every key.
- **By test.**
  - `pnpm test test/update-callback.types.test-d.ts test/update-all-callback.types.test-d.ts test/update-callback.test.ts`: 3 files, 50 tests passed, no type errors.
  - A scratch type test (deleted) checked `keyof MutationUpdateValues` for `Post` (fields and `comments`, `author`), `Comment` (fields only), `scope.Audit` (non-default namespace, fields only) and the polymorphic `Task` (fields with the discriminator, five relations). All equal the expected key sets.
  - `scope.Audit` with `{ message: a.message }` compiles and `{ title: 'x' }` is refused.
  - `variant('bug')` with a relation callback compiles. A variant collection uses the base model's types, as before.
  - The discriminator is refused.
- No fixture model has relations and no fields of its own. The `chore` variant in `variant-with-no-fields.types.test-d.ts` has no fields of its own but also no relation, and is reached through the base model's collection.

**2. The implementer's evidence: right, by reading.**
- **PSL.**
  - `resolveOwnerField` in `psl-parser/src/binder.ts:1000-1005` resolves a relation's `fields:` against `ctx.owner.fields`, the model's own declared fields. Anything else is "Cannot find field … on …".
  - `resolveReferencedField` (`:1007-1022`) resolves `references:` against the target type's own fields.
  - So a relation needs a field of its own on the model that holds the key. The other side's `references:` needs one on the referenced model.
  - An N:M relation goes through a junction model whose relation to the variant must reference a field of the variant.
  - A variant without fields of its own can therefore not be on either side of a relation.
- **TypeScript builders.**
  - In `contract-ts/src`, `discriminator`, `variants` and `base` appear only as pass-through in `describe-model.ts:116-118` and in `build-contract.ts`, which reads them.
  - `contract-dsl.ts` and `contract-lowering.ts` never set them, so the TypeScript surface authors no variant.
  - A non-variant model with a relation needs a field of its own for the join.
- I found no producible shape.

**3. Slice text.**
- The README, the skill reference and the upgrade fragment do not mention `ScalarValueFields`, `MutationUpdateValues`' structure or relation-only models. Their statements about values, keys and relations are unchanged in meaning.
- The amended spec paragraph and edge-case row state the new behaviour truthfully.

**Scoreboard.**
- Size: 730 changed lines against `c65be4d0ca6a5` (711 insertions, 19 deletions, without `projects/` and `api.txt`).
- `git diff --stat c65be4d0ca6a5 HEAD -- '*.test-d.ts' 'test/integration/test/ports'` still lists only the new type test file and the three port files.
- The other rows are unchanged from round 7.

**Verdict for the slice at `be7c16405f920`:** SATISFIED. No findings.

### Round 9 (list expression check, merge of `main` at rc.28)

**Scope.**
- `78623fc9107aa`: `ScalarUpdateValues`, the two type test files.
- `752b61e159edd`: README, both fragment copies.
- `412234ac46847`: `api.txt`.
- `741b87008313a`: the merge of `main` `67eb156f31627`.
- `b85e1b131ea22`: the break records.
- `3e69e2d99b2a0`: spec.

`origin/main` is `67eb156f31627`.

**1. The check.**
- The expression alternative of a field gains `& ([ModelFieldDef<…>] extends [{ readonly many: { readonly elementNullable: boolean } }] ? unknown : { many?: never })`.
- **What carries a `many` property today.** I searched the ORM client, the SQL lanes and the target and extension sources:
  - `many: true` in `sql-builder`'s `raw-query.ts:143` (the query builder's list `returns`) and `table-proxy.ts:108` (a list column of the query builder);
  - `many?: true` in the contract-free `table.ts`.
- **What does not.**
  - The ORM's `OrmRawSqlBuilder.returns` (`types.ts:810-816`) has no `many`.
  - `ScalarModelAccessor` fields have no `many`.
  - slice 1's `Condition` has `many?: never`, and `FunctionCondition` has none.
  - No query operation of the targets or extensions returns `many: true`.
  - Nothing types `many: false` or `many: boolean`.
- So the change refuses only an expression typed `many: true`. An `fns` result, `fns.raw(…).returns(…)`, an accessor field, a condition and an operation through `fns` keep compiling; the two existing callback type test files pass.
- **The conditional.**
  - It reads the field's own definition through `FieldsOf<…, NsId>`, so a field in a non-default namespace is read in its own namespace.
  - A fixture list field is `many: { elementNullable: false }` or `{ elementNullable: true }`; both take the list branch. Probed on the soft-delete `Tag`: `labels` and `notes` (nullable elements) take a list expression; `name` refuses it.
  - A field without `many`, or with `many: false`, takes `{ many?: never }`.
  - A loosely typed fixture (`any`) takes the list branch, which leaves it as loose as before.
- The check is right. Its list branch is not pinned by a test (F6).

**2. The new tests.**
- With the conditional made `unknown` in a scratch edit (restored), exactly the two new negative tests fail ("refuses a list expression for a scalar field" in each file), and nothing else.
- `update-all-callback.types.test-d.ts` changes by additions only against `main`: 9 added lines, 0 removed.
- The positive test passes with the list branch removed (F6).

**3. Text.**
- **README:** the new line in "These are type errors", "an expression whose type marks it as a list (`many: true`) for a field that is not a list", is true for all three methods. It agrees with the "These are not checked" bullet: that bullet is about `.returns(...)`, which declares no `many`, so an `fns.raw` is still not checked for list-ness.
- **Upgrade change `orm-update-callback-list-expression-for-scalar-field`, both copies identical:**
  - It is report-and-ask with no edit and no detection pattern, so an agent cannot change what a call writes.
  - "released in `8.0.0-rc.26`" is true: slice 4's commit `af32d5340aa48` is an ancestor of `v8.0.0-rc.26`.
  - "the database refused the `UPDATE` it sent" holds for a list SQL value into a scalar column on Postgres. On the other targets there are no list columns.

**4. The merge and the records.**
- **`orm-extension-supabase/api-breaks.json` at HEAD:** `main`'s 25 records in `main`'s order, identical, followed by two added records (`SupabaseDb`, `SupabaseSchemasDb`, `type`, `break`, `8.0.0-rc.28`).
- **`orm-family-sql/api-breaks.json`:** `main`'s 562 records unchanged, plus three added (`Collection` type, `Collection` value, `orm` value, all `break`, `8.0.0-rc.28`).
- `git diff 67eb156f31627 HEAD -- 'packages/9-public/**/api-breaks.json'` adds exactly five `"lastRelease": "8.0.0-rc.28"` lines and removes none. The root version is `8.0.0-rc.28`.
- Whether the fingerprints match is for CI's `API compatibility` job; `api:check` passes per the implementer.

**For the orchestrator.**
1. The spec's "Types" section still says "`ScalarUpdateValues` and `ExactUpdateValues` are not changed, because slices 6 and 7 build on them in parallel". Since `78623fc9107aa`, `ScalarUpdateValues` is changed: the "API changes" line and the edge-case row say so. The sentence contradicts them. Slices 6 and 7 should know about the new `many?: never` before they rebase.
2. The row "No existing type test changes, other than the four port-test lines" does not say additions are allowed. The nine added lines in slice 4's `update-all-callback.types.test-d.ts` change no existing test, which is the row's intent. To be exact, reword it to "No existing type test is changed or removed, other than the four port-test lines; tests may be added".

**Verdict for the slice at `3e69e2d99b2a0`:** ANOTHER ROUND NEEDED, for F6 (low; one test line, or dropping the conditional). Everything else checked in this round holds.

### Round 10 (F6)

**F6: closed.**
- `44724d63ab777` adds `tag.update(() => ({ labels: textList }))` to the positive test, now "takes a plain array, another list field and a list expression for a list field". It asserts the call has the object form's type.
- **Probe:**
  - I copied `src/types.ts` to the scratchpad and set the list branch of `ScalarUpdateValues`' conditional to `{ many?: never }`.
  - With that change, `pnpm test test/update-callback.types.test-d.ts` fails exactly that test (line 187); the other 18 pass.
  - With the file restored from the copy, all 19 pass with no type errors, and `git status` is clean apart from this record.
- The test is an addition to this slice's own type test file and does not change slice 4's file.

**Since round 9.** The spec's "Types" paragraph now says `ScalarUpdateValues` keeps its name and parameters and gains the list check, which resolves round 9's "for the orchestrator" item 1. The type-test done condition is reworded as round 9 suggested, and the scoreboard row follows it. At the pull request head `5a6b7481441a9` the coordinator reports all 26 CI checks passing, including `API compatibility` with no record needed for `ScalarUpdateValues`.

**Findings.** F1 to F6 are closed; none is open.

**Verdict for the slice at `5a6b7481441a9`:** SATISFIED.

### Round 11 (second walkthrough, rebase onto the `updateFirst` rename)

Reviewer: a fresh subagent. Scope: `git diff origin/main...HEAD` at `a4c99836276aa`, 6 commits on `d546693bc1396` (#31350); old head `backup/update-callback-before-rebase`. Scratch files went to `wip/r11/`; every source edit was restored, and `git status --short` showed only this record afterwards.

**1. Requests 2 to 5, and nothing else.**
- I normalised the slice diff of the old head (`67eb156f31627..backup/update-callback-before-rebase`) and of the new one by replacing `updateFirst`/`deleteFirst` with `update`/`delete`, and compared the two (`wip/r11/old-norm.diff`, `new-norm.diff`). `src/` and every test file are identical between them. The differences are the README sentence on unknown keys, the two "Writes without `RETURNING`" bullets, the fragment's rename paragraph and `(?:First)?` in its patterns, the exception clause in `orm-update-input-scalar-field-expression`, `api.txt`, and the break records (now edits of #31350's records instead of five new ones).
- So the behaviour is the one round 10 accepted plus requests 2 to 5. At run time only `#updateData`'s parameter type changed (it accepts `MutationUpdateInput`); its body returns an object unchanged, as before.
- Request 3: `MutationUpdateInput = ScalarUpdateValues & UpdateRelationFields`; `MutationUpdateValues` is gone from `src/` and from `api.txt`; `updateAll` and `updateAndCount` take `ScalarUpdateValues` in both signatures; `upsert` keeps `ScalarUpdateInput` (`collection.ts:2313-2329`). `relation-mutations.ts:49` and `nested-mutations.ts:1287` take the type of a `Contract<SqlStorage>, string` input and a `castAs`; nested writes use `RelationMutationUpdateAllData`, which is unchanged, so what nested writes accept is unchanged.
- Request 5: `ExactKeys<Values, Allowed>` is the operator's shape; no other helper of that kind exists in the package (`git grep`); it is not exported from the entry point.
- Requests 2 and 4: the variant test reads `t.priority` after `variant('feature')`; on the base `Task` collection the same read is TS2339 (probe), so the test fails if the variant is not passed. The mutator test and its helper are gone, and "takes a relation callback beside a value" keeps a relation callback in an accepted call. The imports of `ModelCallbackTools` and `VariantAwareModelAccessor` are gone.

**2. Types.** Scratch `test/zz-review-r11.types.test-d.ts` (copy in `wip/r11/`), type-checked with the package's `tsc` at HEAD and with `main`'s `types.ts` and `collection.ts` copied in (restored with `git checkout`):

| Case | `main` | HEAD |
|---|---|---|
| Object form, literal with an unknown key, all three methods | refused | refused |
| Held `{ nope: 1 }`, all three methods | refused | refused |
| Wrong plain value, `null` for a non-null field, all three | refused | refused |
| Discriminator, all three (polymorphic `Task`) | refused | refused |
| Relation in the object form of `updateAll`, `updateAndCount` | refused | refused |
| Expression in `upsert`'s `update` | refused | refused |
| `Comment` (no relations): `updateFirst(fn)` with `fn` returning `{ nope: 1 }`; held `{ nope: 1 }`; `() => 5` | compile | refused (F1 stays closed) |
| `Comment`: `updateFirst(fn)` with `fn` returning `{ body: 'x' }` | compiles | compiles |
| Concrete `ScalarUpdateInput<…, 'Post'>` value to the three methods | compiles | compiles |
| Generic `ScalarUpdateInput<C, M>` to `updateAll`, `updateAndCount` | compiles | compiles |
| Generic `ScalarUpdateInput<C, M>` to `updateFirst` | TS2345 | TS2345 |
| Generic `MutationUpdateInput<C, M>` to `updateFirst` | compiles | compiles |
| `MutationUpdateInput` value as `upsert`'s `update`; its `title` read as `string \| undefined` | compile | refused (named in `orm-update-input-scalar-field-expression`) |
| `updateFirst<typeof matching>(…)` | compiles | TS2558 (named in `orm-update-one-type-argument`) |
| `updateFirst<{ title: string }>(…)` | TS2344 | TS2558 |

Nothing that compiled before stops compiling other than what the fragment names. Not probed: a custom collection class that overrides `updateAll` or `updateFirst` with the old parameter types.

**4. Tests can fail.** Each check removed in a scratch edit of `src/types.ts` or `src/collection.ts` (restored from a copy), then the package's `tsc`:
- `codecId: string`: the three object-form tests "refuses a column of another codec", and the callback tests at `update-callback.types.test-d.ts:89` and `update-all-callback.types.test-d.ts:110`, report TS2578.
- `nullable: boolean`: the three object-form nullable tests and the two callback ones.
- List branch `{ many?: never }` → `unknown`: the three object-form list tests and the two callback ones.
- `ExactKeys` without its `never` mapping: the unknown-key tests of both callback files (ten directives).
- `UpdateRelationFields` → `RelationMutationFields`: the four negative tests on `Comment`.
- `upsert`'s `update` → `ScalarUpdateValues`: the `upsert` test.
- The three files with `PlainValues`: each asserts the same plain type as on `main`, read through `Exclude<…, Expression<ScopeField>>`. `Exclude` keeps a `Promise`, `any` or a wrong plain type, so each assertion still fails for what it failed for before. The header of `codec-async.types.test-d.ts` is now inexact (F10).
- `pnpm test` no longer runs `*.test-d.ts` (vitest reports "No test files found" for them since `0eaeaa251128f`); the type tests are enforced by the package's `typecheck` and the repository typecheck. The implementer's typecheck gate has 0 errors.

**3. Run time with an expression in the object form.** `updateFirst` → `runOrmCall` → `#updateFirst` → `#updateData` (returns the object) → `parseMutationInput` → `updateFirstGraph` → `updateAst` (`isExpression(value) ? value.buildAst() : param`). `updateAll` and `updateAndCount` → `updateValuesOf(…, #updateData(data))` → `updateAllGraph` → `updateAst`. The key-column refusal is `Update.checkIfCanRun` on the built `UPDATE`, whichever form produced it. A scratch mock-runtime test confirms the SQL and the refusal for the object form (F7). The implementer's claim is true for an application; it is not a reason a test cannot exist (F7).

**5. The rename.** Every added line that names `update` or `delete` is a change id, a test-file name, `upsert`'s `update` key, `RelationMutationFields<…, 'update', …>`, or a detection pattern that matches both names on purpose. No test title, README, skill or fragment sentence refers to a collection or relation-mutator method `update` or `delete` as current.

**6. Upgrade fragment.** Every statement checked against the probes above and the code:
- `orm-update-one-type-argument`, `orm-update-callback-list-expression-for-scalar-field`, `orm-update-input-scalar-field-expression`: true, apart from the example in the summary of the first (F9). "A value typed `ScalarUpdateInput` is still accepted by `updateFirst`, `updateAll` and `updateAndCount`" holds for a concrete model; for a generic `M` it never held for `updateFirst`, and still holds for the other two.
- `orm-update-first-parameter-field`: the rewrite is right for a relation field only (F9).
- `orm-update-function-on-model-without-relations`: the before/after of each form is true; the example `() => 5` and the sentence on how calls are found are not (F9).
- Detection: `(?:First)?` matches both names; `(?!\s*\[)` still excludes the MongoDB array form under either name; `Parameters<[^>]*update[^>]*>\[0\]\[` matches `['update']` and `['updateFirst']` lookups.
- With #31350's fragment, in either order: callback first, the intro paragraph names the rename and every pattern matches the old name, so the calls are found before they are renamed, and its rewrites (`MutationUpdateInput<…>['comments']`, dropping a type argument) do not depend on the name. Rename first, #31350's step 1 turns `Parameters<typeof users['update']>[0]['posts']` into the `updateFirst` lookup, which then fails to compile, and this fragment's pattern and type error find it. Neither order tells the user a wrong thing beyond F9.

**7. Fact checker's list.**
- "to-one" → "many-to-one": real, but "many-to-one" alone is not the fix (F8).
- "second `UPDATE`": real when no first `UPDATE` is sent (F8).
- "runs once per call": real for `updateFirst` when a middleware answers (F8).
- `updateFirst<Values>` → `updateFirst<typeof users>`: real (F9).
- `updateFirst(() => 5)` is now a type error: real (F9).
- "a function passed by name is found by the new type error": real, and it can make an agent miss a call that now writes (F9, should-fix).

**8. API record.**
- `pnpm api:check`: "all 21 lists match the build" (`wip/r11/api-check.log`).
- Fingerprints, computed with `scripts/public-api/fingerprint.mjs` (`wip/r11/fp.mjs`): `Collection` `251f4bebdb767510` on `main` → `90b38dca257f2a73` at HEAD; `orm` `9ed277b37c6b7a2b` → `74d32d73c174965f`; `SupabaseDb` and `SupabaseSchemasDb` unchanged (`0574186aacc47977`, `104e7a571f55dfe5`), because that package's `api.txt` did not change. All four records carry these values. `MutationUpdateInput` is `04261339e7d60b10` at HEAD, as the implementer computed.
- **No record is needed for `MutationUpdateInput`.** `compat.mjs` compares a type export as `requireAssignableTo<current.X<never, never>, release.X<never, never>>` (`typeArguments` fills each required parameter with `never`). At HEAD, `MutationUpdateInput<never, never>` is `{ [x: string]: unknown }`; on `main` it is `Partial<DefaultModelInputRow<never, never, never>> & Partial<{}>`, whose values are `unknown`; the HEAD type is assignable to the `main` type (scratch type test). So the comparison passes, as it did for `ScalarUpdateValues` on CI in round 10.
- Reasons: each states what changed and is true; the `Collection` reasons name the union parameter and `Expression` in `MutationUpdateInput`.

**9. #31339 (`origin/worktree/update-expressions-nested-update-callback` at `1ff76aa6ee884`, read only) once this branch is on `main`:**
- Does not compile: `RelationUpdateCallback` (`types.ts`, about line 2144 there) returns `ExactUpdateValues<Values, TContract, ModelName, NsId> & { … }`; the type no longer exists. `ExactKeys<Values, ScalarUpdateValues<TContract, ModelName, NsId>> & { … }` is the same type.
- Changes meaning: its nested callbacks get the list check of `ScalarUpdateValues` (an expression typed `many: true` refused for a field that is not a list). Its tests do not use one.
- Text that becomes false: its README "A collection's `updateFirst` and `upsert` take the object form only" and the skill reference "a collection's `updateFirst` and `upsert` take the object form only"; this branch's README "The types of `upsert` and of the nested writes of a relation take plain values only" and "`upsert` and the nested writes of a relation take the object form only" become false for the nested callback. The nested object form (`RelationMutationUpdateAllData`) still refuses an expression while the top-level object form takes one; whoever merges second states which.
- Conflicts: both edit the same paragraphs of "Updating with expressions", the same sentence of the skill reference, `test/integration/test/sql-orm-client/update-callback.test.ts`, `unique-key-writes-sqlite.test.ts`, `orm-writes.ts`, `api.txt`, and the `Collection` type/value and `orm` value records of `orm-family-sql/api-breaks.json` (#31339 sets `56394db51d17c50f` and `aa06a9957aba71ed`); the fingerprints have to be recomputed on the merged `api.txt`, and the reasons joined.
- Its fragment's patterns overlap this one's; both report rather than edit, so an agent may report the same call twice.

**10. Repository rules.** Added lines in `*.ts`: no comments, no `any`, no bare `as` in `src/` (the two `as` are in test files), no import with a file extension other than the existing `.json` import, no "should" in test titles. The run-time tests assert whole statement lists and whole rows with an explicit `select`, as in rounds 1 and 3.

**Gates.** Logs `wip/gate-*.log` were written between 18:15 and 18:26, after the code commit at 18:13 (later commits are documents and records); typecheck 0 errors; live tests 186 passed, 1 skipped. I re-ran `pnpm api:check` and the 12 integration files (167 passed). Not re-run: build, repo-wide typecheck, lint, `lint:deps`, `lint:ratchets`, `lint:skills`, upgrade coverage, the live tests.

**For the orchestrator.**
1. The amendment says the older passages of the slice spec "are rewritten to the final names when the change is implemented". They are not: the signature block (`ExactMutationUpdateValues`), "Types" (`MutationUpdateValues`, `ExactUpdateValues` keeps its name), "API changes" ("New export `MutationUpdateValues`"), "Scope", the edge-case row on a model with relations and no scalar fields, and "Open questions" still name the removed types, and `update` throughout.
2. #31339: the items under point 9 are for whichever pull request merges second.

**Verdict for the slice at `a4c99836276aa`:** ANOTHER ROUND NEEDED, for F9 (should-fix: two sentences and two examples in both fragment copies). F7, F8 and F10 are low.

### Round 12 (F7 to F10, rebase onto #31359)

Reviewer: a fresh subagent. Scope: the fix commits `7e89960f51868` and `a7a67a38518ec`, and the last rebase; head `a7a67a38518ec`, 9 commits on `origin/main` `53203cbb99998`, old head `backup/update-callback-before-rebase-2`. Scratch files and logs are in `wip/r14/`. Every source edit was restored from a copy, and the scratch type test was deleted.

**1. F9: closed.** Both copies of `upgrade-instructions/pending/orm-update-callback/` have the same edits; outside them the copies differ only in the lines that already differed (the example `Parameters<…>` lookup and "an ORM collection").
- Line 5: `updateFirst<typeof posts>(...)`. `updateFirst` has two type parameters without defaults (`collection.ts:2418`), so one type argument is TS2558; round 11 showed `updateFirst<typeof matching>` compiled on `main`.
- Lines 12 and 51: `ScalarUpdateInput<…>['title']` and `MutationUpdateInput<…>['title']` on `main` are both `Partial<DefaultModelInputRow<…>>['title']`, so the new sentence names the type the parameter's field had. At HEAD `MutationUpdateInput` is `ScalarUpdateValues & UpdateRelationFields`, whose scalar fields include `Expression`.
- Line 57: `() => ({ body: 'x' })` is a function that compiled before and is now written; `() => 5` is named as no longer compiling, which agrees with the type test "refuses a callback that returns no object".
- Line 60: the text now says which pattern finds what, and that a function passed by name whose result type-checks is found only by the third pattern or by reading the calls. That is true (round 11's probe on `Comment`).
- Third pattern. The upgrade flow compiles each `matches` entry with `new RegExp(pattern)` and no flags and tests the whole file (`skills/prisma-8/references/scripts/find-detection-hits.ts`, `test/integration/test/upgrade-instructions/guide-detections.ts`, the recording skill). I parsed both copies with `gray-matter` as `guide-detections.ts` does and compiled the decoded pattern (`wip/r14/detect.mjs`, `detect.log`). It matches `.updateFirst(fn)`, `.update(fn)`, `.updateFirst( held )` and `.updateFirst(this.values)`. It does not match `createHash(…).update(content).digest('hex')`, also with a line break before `.digest`, `.updateAll(fn)`, an object literal, an inline arrow, `JSON.stringify(a)` or two arguments. It matches `hash.update(content);`, which the text names as a false positive. Over the tracked `*.ts, *.tsx, *.mts, *.cts` files it hits 12. Some hits are true candidates: `updateFirst(data)` in tests, and `updateFirst(update)` in `orm-better-auth/src/adapter.ts:284`. The others are `hash.update(content)` (`hashing.ts:32`) and `input.update(accessor)` in the Mongo ORM's source. The text tells the agent to check that a call is on an ORM collection of a model without relations before it reports, so these false positives do not lead to a wrong report.
- Front matter summaries: those of `orm-update-one-type-argument` and `orm-update-first-parameter-field` match the corrected body. The summary of `orm-update-function-on-model-without-relations` is unchanged. It agrees with the body, but it does not mention that a function whose result does not type-check no longer compiles. The consumer's agent follows the body (recording skill, step 3), so I do not file this.
- Observation, not filed: `posts` in `updateFirst<typeof posts>` is not defined in the fragment. If it is an unfiltered collection, the call was TS2344 on `main` too, because `Self extends HasWhere`. The pattern finds the call either way, and the instruction to remove the type argument is the same.

**2. F8: closed.**
- README line 159: `partitionByOwnership` (`relation-mutations.ts:154`) treats only `N:1` as parent-owned. The key-holding side of a one-to-one is `N:1` in the contract (`Profile.user`), and the other side is `1:1` (`User.profile`). `addBeforeWrite` turns `connect`/`create` into key payloads, `disconnect()` into `nullColumns`, and a `disconnect` with criteria into `unlinksAfterWrite`. `withUpdateDefaults` puts `nullColumns` before the defaults. `updateFirstGraph` (`collection-graphs.ts:259-270`) sends no record `UPDATE` when there are no values and no key payload. The sentence says each of these. It uses the README's own wording for the key-holding side (lines 407, 458 and 460).
- README line 138 and skill reference line 358: `updateFirst` calls `#updateData` inside the `run` function of `runOrmCall` (`collection.ts:2441-2445`); `updateAll` and `updateAndCount` call it when the method is called. "At most once per call" with the parenthesis is true and reads clearly.

**3. F10: closed.** The header of `codec-async.types.test-d.ts:9` now says `MutationUpdateInput` also takes an expression, and that `PlainValues` (line 43, `Exclude<T[K], Expression<ScopeField>>`) removes it before the assertions. Both statements are true. Only the comment changed; no test changed.

**4. F7: closed.** The `describe` "updateFirst with an expression in the object form" has two tests. Their expression values are object literals with `returnType` and `buildAst`; they have no cast. The first test selects `id` and `title` and asserts the row and the whole statement list in one `toEqual`. The second test asserts `ORM.CAPABILITY_MISSING` and that no statement was executed. The file passes, 10 of 10 (`wip/r14/f7-before.log`). Both tests can fail. I made `#updateData` drop expression values from an object (a copy of `collection.ts` is in `wip/r14/`), and both tests failed (`wip/r14/f7-mutated.log`). The first failed on the statement list. The second failed with "promise resolved "null" instead of rejecting". With the file restored, `git diff` on `src/` is empty.

**5. The last rebase.** `git range-diff backup/update-callback-before-rebase-2~9..backup/update-callback-before-rebase-2 origin/main..HEAD` (`wip/r14/range-diff.log`): commits 1 to 3 and 5 to 9 are `=`, and only commit 4 (`6e10ffe1f1388`, the break records) is `!`. The difference is in what #31320 brought from `main`:
- The `Collection` type and value records and the `orm` value record of `orm-family-sql` now keep #31320's ADR 342 sentence after this branch's sentence.
- The fingerprints were recomputed.
- The context in both files has the entries `main` added.

Fingerprints computed with `apiFingerprint` from `scripts/public-api/fingerprint.mjs`, from `origin/main`'s `api.txt` and from the working tree's (`wip/r14/fp.mjs`, `fp.log`):

| Export | `main` | HEAD | Record |
|---|---|---|---|
| `orm-family-sql` `./orm-client` `Collection` | `adeff90484ea4d9b` | `8017ca10c856b417` | `8017ca10c856b417` (type and value) |
| `orm-family-sql` `./orm-client` `orm` | `ed682ddc30119f78` | `60032e89baca222a` | `60032e89baca222a` |
| `orm-extension-supabase` `./runtime` `SupabaseDb` | `0574186aacc47977` | `0574186aacc47977` | `0574186aacc47977` |
| `orm-extension-supabase` `./runtime` `SupabaseSchemasDb` | `104e7a571f55dfe5` | `104e7a571f55dfe5` | `104e7a571f55dfe5` |

Each reason states what this branch changed (the callback, the second type parameter, the union first parameter for the `Collection` records, and the expression in the object form), and each statement is true. `MutationUpdateInput`'s fingerprint changed (`18bed893c33778b8` to `ed99b2134410ad54`). It needs no record, for the reason in round 11 point 8. `pnpm api:check`: "all 21 lists match the build" (`wip/r14/api-check.log`).

**6. #31359 and the list check.** `ListScopeField` is `{ codecId; nullable; many: true; elementNullable }`, so `many: true` still conflicts with `{ many?: never }` in `ScalarUpdateValues`. I wrote a scratch type test (copy in `wip/r14/zz-review-r14.types.test-d.ts`) and ran `pnpm --filter @internal/sql-orm-client typecheck` (`wip/r14/typecheck-probe.log`):
- Refused, with no TS2578: an `Expression<ListScopeField<'pg/text@1', false, false>>` for `Post.title` in the object form of `updateFirst` and `updateAll`, and in the callback of `updateFirst` and `updateAndCount`. Also `t.labels` for `Tag.name` in a callback, and a list with nullable elements for `Tag.name` in `updateAll`.
- Accepted: the same list expression for `labels` in `updateFirst` and in the `updateAndCount` callback, and a list with nullable elements for `notes` in `updateAll`.
- The accessor field `notes` set to `labels` is refused, because the `input` check refuses `readonly (string | null)[]` for `readonly string[]`. That is the existing check on `input`, not the list check.

Without the scratch file the package typecheck has 0 errors (`wip/r14/typecheck.log`).

**7. Other points in the two fix commits.** I found nothing else wrong. The test file adds an import of `ColumnRef` from `@internal/sql-relational-core/ast`, as `callback-tools.edge-cases.test.ts` does. No comment was added to code, and no test title uses "should".

**Gates.** I re-ran `pnpm api:check`, the package typecheck and `test/update-callback.test.ts`. I did not re-run the build, the repository-wide typecheck, lint, `lint:deps`, `lint:ratchets`, `lint:skills`, upgrade coverage, the integration files or the MySQL and MariaDB live tests. The implementer's logs in `wip/r13/` show the 1,819 package tests passing and five integration files passing on the new base. Its first repository-wide typecheck failed in four tasks (three on missing modules before `pnpm install`, and `prisma7-adoption` on a 404 when it fetched the schema engine), and only the three packages were re-run after the install.

**Working tree.** During this round `projects/orm-update-expressions/slices/update-callback/spec.md` changed in the working tree: the paragraph "The method is now `updateFirst`" and the signature with `ExactKeys` were added. That edit is not mine, and I left it as it was.

**Findings.** F1 to F10 are closed; none is open.

**Verdict for the slice at `a7a67a38518ec`:** SATISFIED.
