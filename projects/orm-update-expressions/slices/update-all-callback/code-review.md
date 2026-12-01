# Code review — slice `update-all-callback`

Maintained by the reviewer. The orchestrator writes only "Subagent IDs" and "Orchestrator notes".

## Subagent IDs

- Implementer: (set on dispatch 1)
- Reviewer: (set on the first review)

## Scoreboard

State after the operator's walkthrough (head `79f381e36e97b`), against the slice spec's done conditions as they now read:

| Done condition (slice spec) | State |
|---|---|
| Callback form runs on Postgres, SQLite, MySQL and MariaDB with one `UPDATE` | met: `update-callback.test.ts`, `unique-key-writes-sqlite.test.ts`, `orm-writes.ts` (the order tests were removed by the operator's item 6; the tests of this condition remain) |
| Negative type test for each rejection | met for the seven listed rejections. The relation `count()` was dropped from the list (item 3/5). |
| ~~Object-form value with `buildAst` is bound as a parameter~~ | removed from the slice spec by the operator (item 1); its unit test is removed |
| Assignments sent in the returned order | met (`update-all-callback.test.ts`, "sets the values in the order the callback returned them, with update defaults after them") |
| No existing type test changes | met: the slice's test files in the ORM package are new, and the two existing test files it changes only gain lines |
| "API changes" text and upgrade instructions | met in the branch; `api:check` shows no change in this round (the removed class was not exported) |
| At most 1,000 changed hand-written lines | met: 821 (`git diff --shortstat $(git merge-base origin/main HEAD) HEAD -- . ':!projects' ':!**/api.txt'`: 803 insertions, 18 deletions) |

## Findings log

### F1 — must-fix — app fragment tells the agent it may remove a comparison

**Status after round 3: resolved.** In `37a94723e43ac`, both fragments and both summaries tell the agent not to edit a call that stops compiling and not to remove the condition. The agent reports each call, names the value or narrowing it would propose, says the condition would then match different rows and that before `updateAll` or `deleteAll` this changes which rows are written, and asks. The rule covers a literal and a wider variable alike (app `instructions.md:5, 30`; extension `instructions.md:5, 24`). No instruction to replace a value remains, so the round-2 contradiction is gone. "already ran" is now "compiled before" (app `:24`, extension `:24`). The prose and the summaries say the same thing.

**Status after round 2: still open.** `492f6dae48e4c` removed "or remove the condition", but the new text gives the agent two instructions that contradict each other, and following one of them still changes which rows a write reaches:

- Both fragments say "Do not change which rows the query reaches" and, in the next sentence, "Replace the value with the member the code means only when that is evident, for example a misspelled member" (app `instructions.md:30`, extension `instructions.md:23`). The summaries say "Replace the value only when the member the code means is evident, without changing which rows the query reaches". Replacing a non-member with a member always changes the rows for `fns.eq`, `fns.in`, `fns.ne` and `fns.notIn` on a column that holds that member: by the fragment's own list, `fns.eq(p.status, 'PUBLSHED')` matched no row, and `fns.eq(p.status, 'PUBLISHED')` matches the published rows. Before `deleteAll` or `updateAll`, correcting the misspelling turns a write that touched no row into one that writes rows, which is the case F1 was filed for. An agent cannot satisfy both sentences, and the example the fragment gives (a misspelled member) is the case where they conflict.
- "A new type error … marks a condition that already ran" (app `instructions.md:24`, extension `instructions.md:23`) states that the code ran, which the guide cannot know; it only compiled.

**Change wanted now:** make the rule one the agent can follow without changing a result. For a value that is not one of the field's values, the agent does not change the value on its own: it reports each call with the value it would use (for example the correctly spelled member) and asks the user, and says that the change makes the condition match rows it did not match before. Drop "only when that is evident" from the prose and from both summaries, or keep it only for a call whose result is not written (no `updateAll`, `deleteAll` or other write after it) and say that limit. Replace "marks a condition that already ran" with "marks a condition that compiled before".

**Round 1 text below.**

- **Where:** `upgrade-instructions/pending/orm-fns-comparison-field-input-type/app/instructions.md:26`
- **What is wrong:** "If the value is a literal that is not a member, the code compared with a value the column never holds. Replace it with the member the code means, or remove the condition." An upgrade agent applies this text without a person reading each edit, and removing the condition changes which rows the query reaches:
  - `fns.eq` and `fns.in` with a non-member matched no row. Removing them from a `where` or a `fns.and` widens the filter, and before `deleteAll` or `updateAll` it widens the write to rows that were never written before.
  - `fns.ne` and `fns.notIn` with a non-member held for every non-null row, so removing them also changes what happens to rows where the column is `NULL`.
  - `fns.gt`, `fns.gte`, `fns.lt` and `fns.lte` with a non-member are not "a value the column never holds" comparisons: on a text column they are range conditions that can match rows (`fns.gt(p.status, 'm')`). The function list in the same fragment includes them, so the first sentence of the bullet is wrong for them.
- **Evidence:** the bullet text; `functions.ts:59-66` and `82-89` (`gt`..`lte`, `eq`, `ne` share the `Input` typing, so all of them reach this bullet). A review probe confirmed that each of the eight functions now rejects `'story'` on `Task.type` and accepted it with the accessor shape before the change.
- **Change:** remove "or remove the condition". Say what the old condition did for each kind (`eq`/`in` matched no row, `ne`/`notIn` matched every non-null row, `gt`/`gte`/`lt`/`lte` compared the text order), tell the agent to replace the value with the member the code means and to rewrite a range comparison as `fns.in` over the members it covers, and to stop and ask the user when it cannot tell what the code meant, rather than change the query's result. Keep the extension fragment's wording consistent with whatever the app fragment says.

### F2 — should-fix — the "no `FieldInputTypes` entry" test cannot see an `any` and uses a fixture whose field type does not resolve

**Status after round 2: resolved.** The test now asserts `.branded.toEqualTypeOf<{ codecId: 'pg/text@1'; nullable: false }>()` on `ContractWithTypeMaps<Omit<PolyContract, TypeMapsPhantomKey>, { codecTypes: ExtractCodecTypes<PolyContract> }>`, so the field's codec and nullability resolve and an `any` fails the assertion. A review probe that built the same contract with `fieldInputTypes: ExtractFieldInputTypes<PolyContract>` added failed the same assertion with `input: … Actual: literal string: bug …` (`wip/probe-typecheck-4.txt`), so the test fails when the field gains `input`. The `HandWrittenPolyContract` import is gone.

- **Where:** `packages/3-extensions/sql-orm-client/test/accessor-field-input.types.test-d.ts:17-21`
- **What is wrong:** the test asserts `Extract<keyof …['type']['returnType'], 'input'>` is `never`. `keyof any` is `string | number | symbol`, and `Extract` of that with `'input'` is `never`, so the test passes when the return type is `any` or `never` (`.agents/rules/non-vacuous-verification.mdc`, "Guard type tests against `any` poisoning"). The fixture it uses also does not resolve the field: a review probe asserting `branded.toEqualTypeOf<{ codecId: 'pg/text@1'; nullable: false }>()` on `ModelAccessor<HandWrittenPolyContract, 'Task'>['type']['returnType']` failed with `codecId: … Actual: string` and `nullable: … Actual: true`. So the test checks a field whose codec id is `string` and whose nullability is `true`, which is not the shape a contract without `FieldInputTypes` produces for a real field.
- **Change:** assert the whole return type with `.branded.toEqualTypeOf<…>()`, as the first test does, on a contract whose field codec and nullability resolve and which has no `FieldInputTypes` entry for the field. A small inline contract built with `ContractWithTypeMaps` and `TypeMaps` without the field's entry, as `enum-type.field-output.test-d.ts` and `model-with-no-fields.types.test-d.ts` do, gives `{ codecId: 'pg/text@1'; nullable: false }`. Drop the `HandWrittenPolyContract` import if it is no longer used.

### F3 — low — the tests call a discriminator an enum

**Status after round 2: resolved.** The describe names, test names and both `@ts-expect-error` reasons now say "a field whose input type is a union of values" and "one of the field's values"; no "enum" remains in the file.

- **Where:** `packages/3-extensions/sql-orm-client/test/accessor-field-input.types.test-d.ts:24, 26, 39, 48`
- **What is wrong:** the describe names say "an enum field" and the `@ts-expect-error` reasons say "is not a member of the enum", but `Task.type` in the polymorphism fixture is `type String` with `@@discriminator(type)` (`test/integration/test/sql-orm-client/fixtures/polymorphism/contract.prisma:30,41`). Its input type is the union of the variant values, not a PSL `enum`. The test names should say what the test uses.
- **Change:** name the field for what it is, for example "a field whose input type is a union of values" in the describe names and "'story' is not one of the field's values" in the `@ts-expect-error` reasons, or switch to a fixture with a PSL `enum` field.

### F4 — should-fix — what `fns.in` and `fns.notIn` matched is wrong for a list that also holds members

**Status after round 3: resolved.** The old result is now stated per value: "a value that is not a member … in `fns.eq` and `fns.in` matched no row; in `fns.ne` and `fns.notIn` excluded no row; in `fns.gt`, `fns.gte`, `fns.lt` and `fns.lte` was compared in text order and can match rows" (app `instructions.md:24-28`, extension `instructions.md:24`). That holds for a mixed list such as `fns.in(p.status, ['bug', 'story'])`: the non-member contributed no row and the call's result came from `'bug'`. "Excluded no row" is also accurate for `fns.ne`: `NULL` rows are dropped by the comparison itself, not by the value.

- **Where:** `upgrade-instructions/pending/orm-fns-comparison-field-input-type/app/instructions.md:26-27`; `extension/instructions.md:23`.
- **What is wrong:** the fragments say that, with a value that is not a member, "`fns.eq` and `fns.in` matched no row" and "`fns.ne` and `fns.notIn` matched every row whose value is not `NULL`". `fns.in` and `fns.notIn` take a list, and a list with one non-member is enough for the type error (`MembershipTest` types every element of `values` as `NoInfer<Input>`, `functions.ts:73-77`). `fns.in(p.status, ['bug', 'story'])` matched the `'bug'` rows, not no row, and `fns.notIn(p.status, ['bug', 'story'])` matched every non-null row except the `'bug'` rows. An agent that reads the guide is told the wrong old result for these calls.
- **Change:** state the old result for the values, not for the whole call: a value in the list of `fns.in` or `fns.notIn` that is not a member matched no row and excluded no row, so the call's result came from the other values in the list. The same rule as F1 then applies to what the agent does with it.

### F5 — should-fix — spec edge cases that dispatch 2 was to cover have no type test

**Status after dispatch 2 round 2: resolved.** Commit `5ce1fe2d7ad96` adds the describe block "updateAll with a callback, edge cases", which has a test for each of the four cases and the optional helper test. Each test can fail; the round note gives the reason for each.

- **Where:** `packages/3-extensions/sql-orm-client/test/update-all-callback.types.test-d.ts` (commit `cd5fb71beedd5`).
- **What is wrong:** dispatch 2's outcome in `plan.md` is "Type tests cover every accepted and rejected case the spec lists under 'Slice-specific done conditions' and 'Pre-investigated edge cases'". These rows of the spec's edge-case table have no test, although the README in dispatch 4 is to state them:
  1. A list column. The spec says a scalar `fns.raw` for a list column compiles, and a column copy between a list and a scalar column is rejected through `input`.
  2. A variant collection. The spec says the callback receives the variant's fields after `.variant(...)`, and a value that reads a field stored in a variant's own table compiles. No test calls `updateAll` with a callback after `.variant(...)`.
  3. A call with one explicit type argument, `updateAll<X>(…)`, stops compiling. The "API changes" text will name this.
  4. A block body with `return` is "checked, and an error is reported on the callback, as for an expression body". There is only a positive block-body test; no block body with a wrong value.
- **Evidence:** review probes (`wip/d2-probe-types-1.txt`) showed the code already behaves as the spec says, so these are missing tests, not missing behaviour:
  - On a contract built with `ContractWithTypeMaps` whose `fieldInputTypes` give `User.name` the type `string[]`, `({ name: u.email })` and `({ email: u.name })` are rejected and `({ name: fns.raw`${u.email}`.returns('pg/text@1') })` compiles.
  - `tasks.where({ id: 1 }).variant('feature').updateAll((t) => ({ title: t.title, projectId: t.priority }))` compiles.
  - `m.updateAll<{ title: string }>(() => ({ title: 'x' }))` fails with TS2558, "Expected 2 type arguments, but got 1".
  - `m.updateAll((p) => { return { title: p.views }; })` is rejected.
- **Change:** add type tests for the four cases, each named for what it shows. The list case can use an inline contract like `UserValuesContract` in the same file. The variant test should also assert, with `expectTypeOf(model).toEqualTypeOf<VariantAwareModelAccessor<…, 'feature', …>>()`, that the callback receives the variant's accessor. Optionally, add one positive test in which a helper annotated as returning `ScalarUpdateValues<TestContract, 'Post'>` is returned from the callback. That is the reason the spec gives for exporting the type, and a probe showed it compiles (`wip/d2-probe-types-3.txt`).

### F6 — low — the SQLite test merges the swap into the callback test

**Status after dispatch 3 round 2: resolved.** In `2ba700f5ea09a` the swap is its own test, "reads the values the row had before the update, so two columns assigned from each other swap". It runs on the seeded row 1 and asserts the count and both stored rows. Left-to-right evaluation would store `ada@example.com` in both columns of row 1, so the test can fail. The first test keeps its name without the swap clause, and its assertions are unchanged apart from row 12's stored values.

- **Where:** `test/integration/test/sql-orm-client/unique-key-writes-sqlite.test.ts:170-208` (commit `f2b863d452ac2`).
- **What is wrong:** the single SQLite test makes three calls: `updateAll` and `updateAndCount` with a plain value, a column and raw SQL, and then a third `updateAndCount` that swaps `name` and `email` on row 12. Its name, "set a plain value, a column and raw SQL in one UPDATE that reads the values the row had before it", does not mention the swap. A reader has to follow row 12 through two updates to see that the last assertion shows a swap: `name: 'Edited', email: 'Grace'` becomes `name: 'Grace', email: 'Edited'`. On Postgres, MySQL and MariaDB the assignment-order behaviour has its own test whose name states it. Those tests are the evidence the README in dispatch 4 will cite for "swaps on Postgres and SQLite, left to right on MySQL and MariaDB". On SQLite that evidence is the last step of a test named for something else.
- **Change:** move the swap into its own `it` in the same describe, named like the Postgres one ("reads the values the row had before the update, so two columns assigned from each other swap"). Run it on a seeded row (`users.where({ id: 1 })`, `({ name: u.email, email: u.name })`), and assert the count and the stored row as a whole. The first test then keeps `updated`, `count`, `sent` and `stored`. That is about 12 more lines; with dispatch 4's 70 the slice is at about 922 of 1,000. Setting `id` from `fns.raw` can stay. In a file about writes by unique key, moving the key by an expression and reading it back through `RETURNING` is on topic.

### F7 — should-fix — the README says an `fns.raw` for a list field is one value that Postgres refuses

**Status after dispatch 4 round 2: resolved.** The bullet in the working tree reads: "`.returns(...)` declares a codec, and the declared codec is not compared with whether the field is a list, so an `fns.raw` that declares the element codec of a list field is accepted for that field; Postgres, the only target with list fields, then decides whether the value the SQL produces fits the column."
- It no longer claims that the SQL yields one value or that Postgres refuses it.
- It states what the types check, and that the database decides the rest. Both are true by the type test "takes raw SQL for a list column …" and the PGlite probe (`ARRAY[…]` accepted, a single text value refused).
- Not naming the accepted and refused SQL in the README is a reasonable choice while no committed test runs them; the slice spec's edge-case table records both.

- **Where:** `packages/3-extensions/sql-orm-client/README.md`, section "Updating with expressions", list "These are not checked", third item (added in `2ecc2aa56fdd0`).
- **What is wrong:** the item says "an `fns.raw` that returns the element codec of a list field is accepted for that field, although it is one value and not a list; Postgres, the only target with list fields, refuses the statement". The codec id that `.returns(...)` names does not say whether the SQL returns one value or a list. For a list field it can only be the element codec, because the accessor's types have no list marker. So `fns.raw` is also how a caller writes a list from SQL, and Postgres accepts that.
- **Evidence:** on PGlite, against a `text[]` column (`wip/c-probe-list-out.txt`):
  - `SET "tags" = "zz_lists"."label"` fails with "column "tags" is of type text[] but expression is of type text";
  - `SET "tags" = ARRAY["zz_lists"."label"]` succeeds and stores `["a"]`.

  The second is the statement `fns.raw`${u.label}`` wrapped in `ARRAY[…]` with `.returns('pg/text@1')` would send. The edge-case type test "takes raw SQL for a list column …" shows the types accept it.
- **Change:** say what is and is not checked, without claiming the result is one value. For example: "an `fns.raw` for a list field is typed by the element codec, such as `.returns('pg/text@1')` for a `String[]` field. The types do not check that the SQL returns a list: Postgres, the only target with list fields, accepts `ARRAY[…]` and refuses a single value." Put the same correction in the slice spec's edge-case row if it carries the "one value" wording.

### F8 — should-fix — the README and the skill still document refusals whose tests item 5 removed

- **Where:**
  - `packages/3-extensions/sql-orm-client/README.md`, section "Updating with expressions", list "These are type errors": the bullets "a relation's `count()`, such as `{ views: p.comments.count() }`, which is [an ordering value for `orderBy`](#ordering-by-a-relation), not an expression;" and "an operation called as a method on a field, such as `{ title: p.title.fullTextHeadline(q) }`; as a value, call the operation through `fns`;".
  - `skills/prisma-8/references/queries-postgres.md:368`, the sentence "A field comparison such as `p.views.gt(100)` is not a value."
- **What is wrong:** the operator's decision, as the slice spec records it (line 198), is "no test or README text for limits a later slice removes, since no release happens between the slices". `9a5ae4ab4c64a` removed the three type tests: the relation count, the field comparison and the method form. The README still states two of those refusals and the skill states the third. Each later slice of the project removes one of these limits: `relation-count-value` (slice 11), `field-conditions` and the method-operation slice 3. Without the tests, nothing in the branch shows the statements are true, so they are the README and skill text the decision excludes.
- **Change:** remove the two README bullets and the skill sentence.
- **Same class, for the coordinator to rule on.** These sentences also describe limits a later slice of this project removes. If the operator's rule covers them too, remove them in the same round; if it does not, say so in the orchestrator notes:
  - README: "`update`, `upsert` and the nested writes of a relation take the object form only." (slices 5 and 6)
  - README: "The ORM has no arithmetic functions, so an increment is written with `fns.raw`, as in the example." (slices 9 and 10)
  - README: "A value that reads a field stored in the variant's own table is not supported yet: it compiles, and the database refuses the statement." (slice 7)
  - The skill's "there are no arithmetic functions, so an increment uses `fns.raw`" and "`update`, `upsert` and nested writes take the object form only".

### F9 — low — three spec sentences still say the object form does not change

- **Where:**
  - `projects/orm-update-expressions/spec.md`, decision 1: "The update functions gain a callback overload; the object form does not change. … only the ORM's input path turns every value into a bound parameter."
  - `projects/orm-update-expressions/slices/update-all-callback/spec.md:20`: "The object form, `updateAll({ title: 'Draft' })`, compiles and behaves as before."
  - `projects/orm-update-expressions/slices/update-all-callback/spec.md:147` (Scope, Out): "`upsert`, and any change to the object form's types or behaviour."
- **What is wrong:** decision 10 and the slice spec's "Run time" section now say that a value with a `buildAst` method is rendered as SQL in the object form as well. The project spec's non-goal line was qualified ("except as decision 10 states"). These three were not.
- **Change:** qualify each one the way the non-goal line is: for example, "the object form does not change, except as decision 10 states for a value with a `buildAst` method". Optional: the historical dispatch plan, `slices/update-all-callback/plan.md`, still names "a bound parameter for an object-form value that has a `buildAst` method" in dispatch 2's outcome and "the `buildAst` unit test" in its hand-off check. A one-line note that the operator removed them would keep it from misleading.

## Round notes

### After the operator's walkthrough

Reviewed `bf9e1ca069eb3..79f381e36e97b`: the implementer's `7933501781b85`, `9a5ae4ab4c64a` and `8158929c1511b`, and the orchestrator's `79f381e36e97b`. I checked them against the six items in "Orchestrator notes" (2026-12-01). The operator's decisions were not reopened.

**Gates and probe.**
- I ran one temporary type probe, now deleted (`wip/r5-probe-types.txt`).
- After deleting it, I ran `pnpm --filter @internal/sql-orm-client test`, which includes both type-test files: 211 files, 2,417 tests, no type errors (`wip/r5-orm-tests.txt`).
- I trusted the implementer's other gates.

**1. Scope.**
- `7933501781b85` is item 1. It removes `src/update-expression.ts` and its imports, makes `updateAst` test `isExpression(value)` and call `value.buildAst()`, removes the unit test of the old rule, and changes the one README sentence.
- `9a5ae4ab4c64a` is items 2, 4 and 5. Its one replacement in `accessor-field-input.types.test-d.ts` is in scope: the negative test "refuse a string that is not one of the values in a comparison method" becomes the exact parameter assertion "take exactly the values in a comparison method", which covers both the accepted and the refused value. That is item 2's intent.
- `8158929c1511b` is item 6. Inlining `notesTable` into `notes` follows from removing its second user.
- `79f381e36e97b` changes only `projects/` files.
- I found no out-of-scope edit.

**2. Which calls render a value with `buildAst` as SQL.** The implementer's list is correct.
- `updateAst` has one caller, `updateRows` (`statement-graph/model-statements.ts:151`). `updateRows` is reached from:
  - `addUpdateAll` (`collection-graphs.ts:129`), used by `updateAll` and `updateAndCount` (`collection-graphs.ts:117`) and by a nested `updateAll` of a relation (`nested-mutations.ts:992`);
  - `addUpdateFirst` (`collection-graphs.ts:182`), used by a nested `update` (`nested-mutations.ts:592`, `:989`);
  - single-row `update` (`collection-graphs.ts:274`);
  - the foreign-key writes of nested `connect`, `disconnect` and `delete` in `nested-mutations.ts`, at `:447`, `:559`, `:788` and `:820`.
- `upsert` builds its `DO UPDATE SET` with `updateAssignments`, and `create`/`createAll` build their values with `normalizeInsertRows`. Both use `ParamRef.of` for every value, so they still bind.
- The slice spec's "Run time" section and the project spec's decision 10 state this correctly for values a user can supply:
  - the spec lists `update`, `updateAll`, `updateAndCount` and the nested `update` and `updateAll`;
  - the foreign-key writes it leaves out carry only ORM-built values.

  Decision 10's "where it builds the `SET` clause" could be read as covering `upsert`'s `SET`, but its next sentences say `upsert` binds, so I file nothing.
- **ORM-internal values on those paths.**
  - The foreign-key writes set `null` (`nested-mutations.ts:438`, `:558`, `:813`) or nothing (`connect`, `{}` at `:791`).
  - Update defaults come from `applyMutationDefaults` (`framework-components/src/execution/mutation-defaults.ts:152-200`): a generator's `generate(params)` result, or a value from the contract. The built-in generators return strings and `Date`s, and a contract value is JSON. None has a method, so none changes behaviour.
  - The one way an ORM-side value could now become SQL is a generator an extension contributes whose `generate` returns an object with a `buildAst` method. No generator in the repository does. Before this change such a value was bound, because only the callback path marked values.
  - The payload of a nested write (`PayloadData`) is merged into the statement's `set` after `updateAst` (`statement-graph/update.ts:57`), as syntax-tree nodes, so it is not affected.

**3. The changed type assertions can fail** (`wip/r5-probe-types.txt`).
- **The comparison-method assertion.** `parameter(0).extract<string>().toEqualTypeOf<'bug' | 'epic' | 'feature'>()` fails for a method whose parameter is `string` ("Expected: literal string: bug, Actual: string") and for one whose parameter is `any` (constraint `never`).
- **The same-type-as-the-object-form assertions.** `expectTypeOf(x).toEqualTypeOf(objectForm)` fails when `x` is `any`. It also fails when `x` is the result of an `updateAll` after `select('id')`, a different row type. A callback form that returned another type, or `any`, would fail every such assertion.
- **Guards against `any`, one per fixture.**
  - `update-all-callback.types.test-d.ts`:
    - `TestContract`: `expectTypeOf(objectForm).not.toBeAny()`.
    - `PolyContract`: the variant test's `toEqualTypeOf<'pg/int4@1'>` on `t.priority.returnType.codecId`, and the discriminator and variant-field `@ts-expect-error` lines.
    - The three `UserValuesContract` instances: `twoEnums` and `lists` have `@ts-expect-error` lines, which an `any` would leave unused. `subset` is built by the same type function, so the `twoEnums` lines guard it too.
  - `accessor-field-input.types.test-d.ts`: `PolyContract` and `PolyContractWithoutFieldInputTypes` keep their exact `.branded.toEqualTypeOf` on the accessor's return type.

  The bare calls that replaced `not.toBeAny()`, such as `tasks.where({ type: 'bug' })`, assert only that they compile. They are not vacuous, because these fixture guards would fail first.

**4. Nothing removed is still referenced, except F8.**
- No test name, import or helper is left unused:
  - `update-callback.test.ts` dropped `createReturningUsersCollection` and `seedUsers`;
  - `everyUser` in `unique-key-writes-sqlite.test.ts` still has a user;
  - `websearchToTsquery` and `ModelAccessor` are still used;
  - `baseContract` is still used by the `ORM.CAPABILITY_MISSING` test.
- The slice spec's done conditions no longer list the `buildAst` unit test or the relation `count()`, and the project spec's done condition on binding is removed.
- The README section has no "next two paragraphs" left, and `#ordering-by-a-relation` is still a valid anchor.
- What remains is F8: the README and the skill state the three refusals whose tests were removed.

**5. Fact check of the changed README text** (earlier version `bf9e1ca069eb3`).

*Rules and facts the new text dropped:*
1. "`slug` receives the title the row had before the update" (about the example).
2. On MySQL and MariaDB the example's result depends on `slug` being assigned before `title`.
3. "Each database evaluates the assignments by its own rules."
4. `({ title: p.slug, slug: p.title })` swaps the two columns on Postgres and SQLite, which read the values the row had before the update.
5. MySQL and MariaDB, with their default settings, evaluate `SET` from left to right, so `slug` receives the value just written to `title`, and both columns end with the old value of `slug`.
6. The advice for MySQL and MariaDB: put an assignment that reads a column before the assignment that changes it. Two columns cannot be swapped there with two column copies.
7. "only" in "Pass an expression through the callback form only".
8. "the object form never renders a value as SQL". This had to go: after item 1 it is false for a value with a `buildAst` method that a cast gets into the object form.

*Remaining claims in those passages, checked:*
- **"The example is written for Postgres; on another database only the codec id passed to `.returns(...)` changes."** The dispatch 3 tests use the same shape with `sqlite/integer@1` and `mysql/int@1`. `+ 1` and the column copy are the same SQL on all four. Because `slug` is assigned before `title`, the result is the same on every database as well. The README no longer says that, which is the operator's decision.
- **"(codec ids are explained below)"**: the paragraph "A field's codec id is …" follows.
- **"The assignments are sent in the order the callback returns them, followed by the model's update defaults."** The unit test "sets the values in the order the callback returned them, with update defaults after them" still exists and asserts the SQL.
- **`@onUpdate(now())` in PSL and `.onUpdate(gen.now())` in TypeScript.** Both spellings are used in the repository, for example in `packages/3-targets/postgres/9-facade/test/contract-builder/define-contract.test.ts:51` and `test/native-type-parity.test.ts`.
- **"It is generated only for the fields the update does not set."** `mutation-defaults.ts:189` skips a field the values carry.
- **"How the assignments are evaluated is up to the database."** True: the ORM sends the assignments in order and does not reorder them.
- **"A returned expression becomes SQL; every other value is bound as a parameter."** `mutation-statements.ts:346`.
- **"Pass an expression through the callback form: the object form's type refuses one."** True on every contract whose types resolve; probes in investigation A, case A2. It is not true on a contract whose codec types are `any`, such as the ORM package's own `collection-methods` fixture. That is the fixture fault recorded earlier, not a README matter.

*Contradictions elsewhere in the section:* none from the removed paragraph. No sentence refers to it any more. The example still assigns `slug` before `title` without saying why, which is harmless; the slice spec records the reason (line 18).

*Sentences I could not follow:* none.

**6. Slice 11 and the changed spec passages.**
- The plan's slice 11 entry agrees with the rest of the plan and the spec:
  - the table row is `11 | relation-count-value | update | 4 | 400`;
  - the total rises from 5,550 to 5,950 lines, and the plan says "Eleven slices" in both places;
  - Thread B is "slice 4, then 5, 6, 7 and 11 in parallel", repeated in "Slices 5, 6, 7 and 11 in parallel after 4";
  - the project spec's decision 3 names the slice, and the rejection table in "At a glance" no longer has the `count()` row.
- Slice 11's three open points are real:
  - `COUNT(*)` is `bigint` on Postgres, so an exact-codec check refuses it for an `int4` field;
  - to-one relation fields;
  - MySQL's refusal of a subquery on the table being updated (error 1093), which applies to a self-relation.
- Searching `spec.md` and `plan.md` (project and slice) for "count()", "always bound", "binds" and "object form" leaves only the three sentences in F9 and the historical dispatch plan.

**Line budget.** 821 changed lines against the merge base with `origin/main` (`7703944428dcf`), `projects/` and `api.txt` excluded. `origin/main` itself has moved since the rebase, so a diff against it now counts `main`'s own commits.

**Worktree.** The untracked `packages/9-public/@prisma/orm-extension-paradedb/` from the last round is still there. Do not stage it.

### After the rebase

The branch is now 27 commits on `origin/main`: 22 rebased and 5 new. I reviewed the rebase and the five new commits (`d596b55f0e1c3`, `caec037fa2c55`, `f7b3de7d52832`, `2ada0894a424a`, `03b8958aca88c`). I trusted the implementer's gate runs and did not repeat the fact checker's work.

**1. The rebase.**
- `git range-diff 98075ccaf94ba..backup/update-all-callback-pre-rebase origin/main..HEAD` marks all 22 rebased commits `=`, so their patches are identical (`wip/rebase-range-diff.txt`). The five new commits are the only additions.
- The slice's own changes are identical before and after. For `sql-orm-client/src`, `sql-orm-client/test`, `test/integration`, `mysql/3-live-tests` and `upgrade-instructions`, I compared the changed lines of `git diff 98075ccaf94ba backup/…` with those of `git diff origin/main 4cd6393d59f67`. The checksums match for each path.
- `main` did not touch the slice's code paths:
  - In `collection.ts` it changed `distinctOn`, the lock methods and their docs (capabilities now read from `requiredCapabilities`). `updateAll`, `updateAndCount`, `#updateData` and `#callbackTools` read as before (`collection.ts:2482-2591`).
  - In `mutation-statements.ts` it changed only `InternalError` to `InvariantError` in `normalizeInsertRows`. `updateAst` still replaces a marked value's parameter (`mutation-statements.ts:334-347`).
  - In `statement-graph/update.ts` only the text of the `ORM.CAPABILITY_MISSING` error changed, now built by `capabilityUnavailableMessage` with `db.returning`. The check is the same: a read-back key column whose value is not a `param-ref`.
  - `types.ts` and `update-expression.ts` have no difference from the pre-rebase branch.
- No release happened on `main`: the root version is still `8.0.0-rc.25` and `upgrade-instructions/releases/` did not change. The fragment `orm-fns-comparison-field-input-type` is still under `pending/`.

**2. The tests without `RETURNING` after #31263.**
- `hasContractCapability` now reads `contract.requiredCapabilities.db.<name>` (`collection-contract.ts:1034`). `rulesFor` and `Update.checkIfCanRun` both use it.
- The unit test "refuses to set a key column by an expression on a database without RETURNING" builds its contract with `withoutCapabilityKeys(baseContract, ['returning'])`. `main` rewrote that helper to delete the key from every group of `requiredCapabilities`. So the contract no longer requires `db.returning`, the update takes the read-back path, and the test still asserts `ORM.CAPABILITY_MISSING`. If the check were removed, the call would resolve and the test would fail.
- The tests with `RETURNING` use `withReturningCapability`, which now sets `requiredCapabilities.db.returning`. They assert `RETURNING` in the exact SQL, so a contract that lost the capability would fail them.
- The integration and MySQL tests assert their full statement lists:
  - `UPDATE … RETURNING` on Postgres and SQLite;
  - key `SELECT`, `UPDATE`, read-back `SELECT` on MySQL and MariaDB.
  With the gates green, each still runs the path its name says.

**3. The new type test (`f7b3de7d52832`).** "refuses a field comparison as a value": `@ts-expect-error` on `matching.updateAll((p) => ({ views: p.views.gt(100) }))`.
- On `TestContract`, whose codec types resolve, `p.views.gt(100)` returns `AnyExpression`. That matches neither the plain-value branch (`number`) nor the expression branch of `ScalarUpdateValues`. My probe in investigation A got the same type error on this contract (`wip/a-probe-types-1.txt`).
- If a comparison became an accepted value, the directive would be unused and the test would fail.
- It does not use the `collection-methods` fixture, whose `any` types would make it vacuous.

**4. Rules for the skill passage and the README sentences.**
- **Skill passage** (`skills/prisma-8/references/queries-postgres.md`, 12 lines). It follows `skills/DEVELOPING.md`:
  - it names no `@internal/*` package;
  - it uses `db.orm.public.Post` as the rest of the file does;
  - it states the default and the limits, and points at the source of truth;
  - it links the README section by a GitHub URL, as the same file links the example queries, because an application agent cannot open a repository path. The anchor `#updating-with-expressions` exists. The URL resolves once this merges to `main`.

  It also meets the lockstep rule ("skill updates ship in the same PR"). The file is 738 lines against the ~200–350 budget. It was 726 before; the excess predates the slice, and splitting it is not this PR's work.
- **`d596b55f0e1c3`.** "When the contract does not require `db.returning`, as on MySQL and MariaDB, …" matches `hasContractCapability` after #31263, and the error text now names `db.returning`.
- **`03b8958aca88c`.** It changes two sentences of "Writes without `RETURNING`" from "reports `returning`" to "requires `db.returning`". I accept that scope here:
  - it corrects wording that #31263 left stale, in a file this PR already changes;
  - it makes that section agree with the sentence `d596b55f0e1c3` wrote;
  - the code it describes is the code the slice's tests run.

  No hard wraps, and the links are unchanged.

**5. Line budget.** `git diff --shortstat origin/main HEAD -- . ':!projects' ':!**/api.txt'` gives 15 files, 927 insertions and 18 deletions: 945 of at most 1,000.

**For the coordinator.** The working tree has an untracked folder, `packages/9-public/@prisma/orm-extension-paradedb/`, holding only build output (`dist`, `dist-api`, `src-gen`, `node_modules`, `.turbo`). `main` deleted that package (#31254, `9f8dd7b7b6a23`), so this is a leftover from builds before the rebase. It is not part of the branch. Remove it before any `git add` of a directory so it cannot be committed.

**Not verified:** CI's `API compatibility` job, and the claims of the skill passage, which the fact checker is reviewing. The operator's decision on a run-time refusal of a syntax-tree node is still open.

### Dispatch 4, round 2

I read the section "Updating with expressions" as it stands in the working tree, at `683ec6a7e6d14`. It includes `2ecc2aa56fdd0`, `f52c2ca0bc858` and `6cecb4c132478`. I did not repeat the doc-review passes.

- **F7 is resolved.** See the status under F7.
- **Only the README after the last test commit.** `git log cd5fb71beedd5..HEAD` lists the following test commits, of which `697b7c4ed24e8` is the last: `8f27ea55c200d`, `f2b863d452ac2`, `5ce1fe2d7ad96`, `2ba700f5ea09a` and `697b7c4ed24e8`. After it come only README and `projects/` commits. `git diff --name-only cd5fb71beedd5 HEAD` outside `projects/` lists only these files, so no source file changed after `cd5fb71beedd5`:
  - `README.md`;
  - `update-all-callback.types.test-d.ts`;
  - `orm-writes.ts`;
  - `orm-family-sql/api.txt`;
  - `unique-key-writes-sqlite.test.ts`;
  - `update-callback.test.ts`.
- **No statement contradicted by this round's probes.**
  - The README says nothing about a field comparison as a value, so investigation A contradicts nothing.
  - "An expression that may be null assigned to a field that is not nullable" is a type error. That agrees with A4: `fns.eq` declares `nullable: boolean` and is refused for a non-null boolean field.
  - "The object form's type refuses one [an expression]" holds on every contract whose codec types resolve (A2). It does not hold on a contract whose codec types are `any`, such as the ORM package's own `collection-methods` fixture, where no value is refused. That is a fault of that fixture, which investigation A records, not a README matter.
  - The moved paragraphs on assignment order and update defaults are unchanged in substance and agree with the four databases' tests.
  - The new sentence under the example ("only the codec id passed to `.returns(...)` changes" on another database) agrees with the dispatch 3 tests, which use `sqlite/integer@1` and `mysql/int@1` in the same shape. The example's order (`slug` before `title`) is the one the MySQL paragraph asks for.
- **Links.** `pnpm lint:doc-links` passes again (`wip/c-doc-links-2.txt`). The new link `#ordering-by-a-relation` resolves to "### Ordering by a relation".
- **Line budget.** 924, unchanged.

**Slice done conditions after this round** (see the scoreboard for evidence):
1. All four databases: met.
2. Negative type tests: met.
3. `buildAst` value in the object form bound as a parameter: met.
4. Assignment order: met.
5. No existing type test changes: met.
6. "API changes" text and upgrade instructions: met in the branch. The text goes into the PR description at opening.
7. Line budget: met.

Not covered by this review: CI's `API compatibility` job, which I expect to report no break but could not run, and the operator's decision on a run-time refusal of a syntax-tree node (investigation A).

### Investigation A: a comparison returned as a value (for the coordinator; not a finding)

All probes were deleted after their runs. Output is in `wip/a-probe-*.txt`.

**A1. Why `t.id.gt(1)` compiles on the `Tag` model.** It is a property of the package's `collection-methods` fixture, not of the callback form.
- That fixture's `contract.d.ts` imports `@internal/extension-pgvector/codec-types`. `@internal/sql-orm-client` does not depend on that package: `require.resolve` from the package fails. The package's `emit` script strips pgvector only from `test/fixtures/generated/contract.d.ts`, not from this fixture.
- With `skipLibCheck`, the unresolved import makes `PgVectorTypes` `any`, so the fixture's `CodecTypes = PgTypes & PgVectorTypes` is `any`.
- Probe (`wip/a-probe-types-2.txt`): `DefaultModelInputRow<NotesContract, 'Tag'>['collectionMethodsTestMarker']` passes `toBeAny()`, and so do `ExtractCodecTypes<NotesContract>['pg/bool@1']` and the field accessor's `returnType`. `ReturnType` of `ModelAccessor<NotesContract, 'Tag'>['id']['gt']` also passes `toBeAny()`.
- The member of `ScalarUpdateValues` that accepts the value is the `FieldInputJsType` branch, which is `any`.
- What a field comparison is on a contract whose types resolve: `ComparisonMethodFns` declares every comparison method as returning `AnyExpression`, the union of syntax-tree classes (`types.ts:232-243`). It has no `returnType` and no `buildAst`, so it matches neither branch of `ScalarUpdateValues`.
- Contracts whose types resolve (`wip/a-probe-types-1.txt`, `-3.txt`, `-6.txt`):
  - the same `collection-methods` fixture emitted under `test/integration`, where pgvector resolves: `({ collectionMethodsTestMarker: x.id.gt(1) })`, `({ label: x.id.gt(1) })` and `({ id: x.id.gt(1) })` are all type errors;
  - `TestContract` (`title`, `views`) and `User.address` (`jsonb`) in the ORM package: type errors;
  - the SQLite `boolean-sqlite` fixture (`active: x.id.eq(1)`): a type error;
  - the MySQL live-test fixture (`Item.on`, `mysql/boolean@1`): a type error.

**A2. The object form.** It has the same types. On the `any`-typed fixture, `updateAll({ collectionMethodsTestMarker: cmp })` with `cmp: AnyExpression` compiles. On resolved contracts it is refused: "Type 'AnyExpression' is not assignable to type 'boolean | undefined'" on the integration fixture, and "… 'string | undefined'" on `Post.title`. The callback form did not introduce this.

**A3. Run time on PGlite.** A comparison returned from a callback, passed through a cast, is not `isExpression`. It is bound as a parameter, and the adapter sends the syntax-tree object as JSON text (`wip/a-probe-a3-out.txt`):
- boolean column (`tags."collectionMethodsTestMarker"`): the database refuses, "invalid input syntax for type boolean: "{"kind":"binary","op":"gt","left":{"kind":"column-ref","table":"tags","column":"id"},"right":{"kind":"param-ref","value":1,"codec":{"codecId":"pg/int4@1"}}}"";
- `int4` column (`posts.views`): refused, "invalid input syntax for type integer: "{"kind":"binary",…}"";
- `text` column (`posts.title`): **stored**. The column now holds the text `{"kind":"binary","op":"gt",…}`. No error.
- `jsonb` column (`users.address`): **stored** as a JSON document, `{"op":"gt","kind":"binary","left":{…},"right":{…}}`. No error.

**A4. `fns.eq(…)` as a boolean value.**
- On the `any`-typed fixture it compiles.
- On a Postgres contract whose types resolve, it is refused for a non-null `pg/bool@1` field. `fns.eq` returns `Expression<BooleanCodecType>`, whose `nullable` is `boolean`, and a non-null field takes `nullable: false`. The error ends "Type 'boolean' is not assignable to type 'false'" (`wip/a-probe-types-3.txt`).
- By `ScalarUpdateValues`' definition it compiles for a nullable `pg/bool@1` field, which takes `nullable: boolean`. No fixture in either test package has a nullable `pg/bool@1` base field. `Memo.pinned` is a variant field and cannot be set through `Note.updateAll`. So that case was established by reading the types, not by a probe.
- Refused on SQLite (`sqlite/boolean@1`) and on MySQL (`mysql/boolean@1`): the codec ids differ (`-3.txt`, `-6.txt`).
- Where it compiles, the SQL is valid and correct. On PGlite, with the types bypassed:
  - `SET "collectionMethodsTestMarker" = "tags"."id" = $1` stored `true` for row 1;
  - `fns.and(…)` rendered `SET … = ("tags"."id" = $1 AND "tags"."id" > $2)` and stored `false` (`wip/a-probe-a3-out.txt`, `wip/a-probe-render-out.txt`).

**My view.**
- In practice the returned-node case is reachable without a cast only when the field's input type is `any` or `unknown`. A contract whose codec types fail to resolve is one such case, as the ORM package's own `collection-methods` fixture shows. There it silently stores the node's JSON in a `text` or `jsonb` column.
- The object form shares the types, but binding the value there is its stated contract. In the callback form, `p.id.gt(1)` looks like an expression and becomes a parameter, so the callback form is where this surprises a user.
- I would not call it a must-fix of this slice. On every contract the slice's tests use, the types refuse it, and the spec puts conditions as values in later slices.
- Still, a run-time refusal is cheap and closes the silent write. In `withMarkedExpressions` (`src/update-expression.ts`), for a value that is a syntax-tree node, throw `ORM.ARGUMENT_INVALID`. The message names the field and says that a field comparison cannot be a value yet.
  - The node can be recognised the way `where` recognises a direct expression: `isWhereExpr` plus an `accept` method, as in `isWhereDirectInput` in `collection.ts:238`. The AST's abstract `Expression` base is not exported.
  - Cost: about 8 lines of source and one unit test of about 15 lines, against the 76 lines left in the budget.
  - Rendering the node as SQL instead would deliver conditions as values with no typing for them. That belongs to the later slices.
- Separately, and not this slice's work: the `any` codec types of the ORM package's `collection-methods` fixture make codec and input assertions on `NotesContract` vacuous. That is worth a ticket: make `@internal/extension-pgvector` resolvable from the package's tests, or strip pgvector from this fixture as `emit` does for the main one.

### Dispatch 3, round 2

Reviewed commit `2ba700f5ea09a`, and also the later test commit `697b7c4ed24e8`.

- **F6 is resolved.** See the status under F6.
- **"takes an operation called through fns and refuses it called as a method on a field."**
  - `fns.fullTextHeadline(p.title, q)` returns a `pg/text@1` expression and compiles for `title`.
  - `p.title.fullTextHeadline(q)` exists on the field. A probe showed its return type is an object of comparison methods (`eq`, `gt`, `asc`, …), not an `Expression` (`wip/b-probe-types-1.txt`). So the `@ts-expect-error` is satisfied by the value check, not by a missing method. If the method form became an expression of `pg/text@1`, the directive would be unused and the test would fail.
  - `@internal/target-postgres` is a dependency of the package, so the `websearchToTsquery` import is allowed.
- **`697b7c4ed24e8`** adds `@ts-expect-error` on `.updateAll(() => ({ priority: 1 }))` after `.variant('feature')`. `priority` is not a field of `Task`, so `ExactUpdateValues` refuses it, and the error is on the callback, which is on the directive's line. The test's name, "gives the callback after variant the fields of the variant, those of its own table too", does not mention the refusal. That is minor and needs no change.

### Dispatch 4, round 1

Reviewed `382057bf06853`, `ef2f61328d0cc`, `5c644a20573d1`, `2ecc2aa56fdd0` (README) and `46071871dce51` (`api.txt`). I did not repeat the doc-review passes.

**`api.txt` (question 1).**
- `46071871dce51` changes only `packages/9-public/@prisma/orm-family-sql/api.txt` (5 lines added, 3 removed). The changes:
  - the `updateAll` and `updateAndCount` lines of `CollectionBase` gain `Values` and the callback in the `data` union;
  - `(not exported) type ExactUpdateValues` is added;
  - the `ScalarModelAccessor` line gains the `input` conditional;
  - `./orm-client: type ScalarUpdateValues` is added.
- Each line matches `types.ts` and `collection.ts`. No other package's `api.txt` changed. The facades list `everything from @prisma/orm-family-sql/orm-client`.

**Will CI's compatibility job need a record?**
- `pnpm api:compat` reports a break when the current build's export is not assignable to the last release's (`compat.mjs:136-140`, `requireAssignableTo<newer, older>`). It compares exports by declared type, not call sites.
- Each change here keeps the new type assignable to the old:
  - the `data` parameter is widened, and method parameters are bivariant;
  - an extra type parameter that is inferred does not affect assignability;
  - accessor fields gain an optional `input`;
  - the `fns` signatures are unchanged. The stricter `where` comes from inference at the call.
- So I expect no reported break, but I could not run the job. Two reasons not to add a record before CI runs:
  - A record needs the 16-character fingerprint and the test name that the job prints (`records.mjs:1-17`, docs "Recording a break you mean").
  - A record whose test is not a break fails the job: "the recorded break is no longer a break. Remove the record" (`compat.mjs:1164-1175`).
- If the job does print a break, the place is `packages/9-public/@prisma/orm-family-sql/api-breaks.json`: copy the printed record, set the reason, and name `@prisma/orm-family-sql` under "## API changes".
- I computed the fingerprint of every existing record in the seven `api-breaks.json` files with `fingerprint.mjs`, against this branch's `api.txt` files. All match their recorded value and are unchanged from the parent branch, so no existing record goes out of date.
- `api:compat:examples` compiles the last release's apps. At tag `v8.0.0-rc.25` no example calls `updateAll<…>` or `updateAndCount<…>`. Each of the 49 `fns.eq/ne/gt/gte/lt/lte/in/notIn(` lines in the tag's examples is present unchanged in this branch's examples, which the repo-wide typecheck compiled. I expect no new example error.

**"## API changes" text (question 2).** I ran `apiChanges` and `checkDescription` from `.github/workflows/scripts/api-changes.mjs` on the parent and head `api.txt`. The labels CI computes are:
- `@prisma/orm-family-sql (not exported): CollectionBase`
- `@prisma/orm-family-sql (not exported): ExactUpdateValues`
- `@prisma/orm-family-sql (not exported): ScalarModelAccessor`
- `@prisma/orm-family-sql/orm-client: ScalarUpdateValues`

The proposed text names all four exactly, each on a line with a reason. `checkDescription` returned `missing: []` and `withoutReason: []`. Its content matches the `api.txt` diff.

**README (question 3).**
- `pnpm lint:doc-links` passes (`wip/c-doc-links.txt`). The three new anchors resolve: `#updating-with-expressions`, `#codec-roundtrip`, `#writes-without-returning`. Lines are not hard-wrapped.
- `pnpm check:upgrade-coverage --mode pr --prev <parent> --head HEAD` passes (`wip/c-upgrade-coverage.txt`).
- Each statement I can check against the code, the tests or my earlier probes holds, with one exception (F7). Statements that hold:
  - the callback runs once and an empty result sends no `UPDATE`;
  - only `updateAll` and `updateAndCount` take the callback;
  - a field interpolated into `fns.raw` is rendered as its column and a plain value is bound;
  - the codec ids per target;
  - each listed type error;
  - the order of assignments and the update defaults after them;
  - the swap on Postgres and SQLite, and left to right on MySQL and MariaDB;
  - `ORM.CAPABILITY_MISSING` for a key column set by an expression without `RETURNING`, which `updateAndCount` accepts;
  - after `variant(...)`, a variant field can be read, cannot be set, and a variant-table field gives a database error.
- The "Writes without `RETURNING`" `updateAll` bullet now says rows are read back "by the new key when the update sets a key column". That agrees with `Update.checkIfCanRun`, which refuses only an expression-valued key, but no test of this slice exercises the object form there.
- The README says nothing about a comparison as a value, so investigation A needs no README change unless the coordinator adds the run-time refusal. In that case, add one line under "These are type errors" or after it.

**Line budget.** 924 at `4f4094964816e`, `projects/` and `api.txt` excluded. F7 is a rewording of one item.

### Dispatch 3, round 1

Reviewed the net diff `git diff cd5fb71beedd5 f2b863d452ac2 -- test/integration packages/3-targets` (commits `8f27ea55c200d` and `f2b863d452ac2`). No source file changed. Gate runs reported by the implementer were trusted. I did not re-run the files: every assertion compares the whole value and the full list of statements, so a passing run cannot be vacuous.

**Done condition 1, per database.**
- **Postgres** (`update-callback.test.ts`):
  - `updateAll` and `updateAndCount` each set `title: 'Edited'`, `userId: p.views` and `views: fns.raw`${p.views} + 1``.
  - The test asserts the returned rows (explicit `select`), the count, both statements with their parameters (one `UPDATE` each; `updateAll` folds into `UPDATE … RETURNING`) and the stored rows.
- **SQLite** (`unique-key-writes-sqlite.test.ts`): the same three kinds of value. The test asserts the rows, the count, the exact list of two statements (`UPDATE … RETURNING` and `UPDATE`) and the stored rows.
- **MySQL and MariaDB** (`orm-writes.ts`; `describeOrmWrites` runs on both servers):
  - `updateAll` sends exactly the key `SELECT`, the `UPDATE` (with the caller's filter and `id IN` the keys) and the read-back `SELECT` by key, all asserted as full statements.
  - `updateAndCount` sends exactly one `UPDATE`.
  - The test asserts the rows (explicit `select`), the count and the stored rows.

**Assignment order, per database (question 2).** Each of these fails if the database behaved the other way:
- **Postgres:** a separate test swaps `name` and `email`. Left-to-right evaluation would store `ada@example.com` in both columns.
- **SQLite:** `email: u.name` after `name: 'Edited'` stores `'Ada'`, the old name; left to right would store `'Edited'`. The later swap on row 12 also discriminates. F6 asks for the swap to be its own test.
- **MySQL and MariaDB:** a separate test sets `id: note.authorId, authorId: note.id` on the row `(1, …, 9)` and asserts `{ id: 9, authorId: 9 }`. A swap would store `authorId: 1`. Using the key column is needed: `Note` has two integer columns, and the text columns cannot be swapped on the seeded row because `summary` is `NULL` and `body` is `NOT NULL`.

**The moved SQLite test (question 3).** It fits the file well enough: its describe names the callback form, and setting `id` by an expression is a write to the unique key. The cost is the merged swap (F6). A reader looking for the callback tests will not guess this file from its name. The Postgres file is named for the feature, so the README can link both.

**Test rules (question 4).**
- Whole-shape `toEqual` everywhere, with explicit `select` on every ORM read in the integration files. The rule's globs do not cover `packages/3-targets/mysql/3-live-tests`. Its stored-row read `db.orm.Note.…all()` without `select` follows the existing tests in that file (`db.orm.User.all()`).
- Timeouts come from the shared helper: `timeouts.spinUpPpgDev`, `timeouts.databaseOperation`, and the MySQL suite's describe-level `timeouts.databaseOperation`.
- Test names have no "should", and there are no comments.
- File sizes: `orm-writes.ts` 469 lines, `unique-key-writes-sqlite.test.ts` 217, `update-callback.test.ts` 81.
- The Postgres file uses the shared fixture contract through the integration helpers. The SQLite and MySQL tests use the contract their files already define.

**Line budget.** 840 changed lines against the parent branch, `projects/` excluded, after `5ce1fe2d7ad96`.

**For dispatch 4.** The README can cite these tests:
- the swap: `update-callback.test.ts` "reads the values the row had before the update …" (Postgres), and the SQLite test once F6 is done;
- left to right: `orm-writes.ts` "evaluates a callback update left to right …" (MySQL and MariaDB);
- the variant-table database error: `wip/d2-probe-sqlite-out.txt` shows the SQLite text "no such column: features.priority". No committed test asserts it, so a README sentence that quotes a message should quote it as an example.

### Dispatch 2, round 2

Reviewed commit `5ce1fe2d7ad96`: 40 lines added to `update-all-callback.types.test-d.ts`, nothing else.

- **List column.** `lists` is `UserValuesContract<string[], string>`, so `name` has the input type `string[]` and `email` has `string`. `fns.raw … .returns('pg/text@1')` for `name` compiles. `{ name: u.email }` and `{ email: u.name }` are rejected. Both fields are `pg/text@1` and non-null, so the only check that differs is `input`. Without it both `@ts-expect-error` lines would be unused, so the test fails. The field is a list by its input type only. That is all the accessor's types know about a list, as the spec says, so the name is accurate.
- **Variant.** Inside the callback after `.variant('feature')`, `expectTypeOf(t.priority.returnType.codecId).toEqualTypeOf<'pg/int4@1'>()` holds, and `projectId: t.priority` compiles. With the base accessor, `t.priority` would not exist and the file would not compile. The test shows the variant's fields, its own table's included, as its name says. It does not assert the whole accessor type as I suggested; reaching a variant-only field is enough to prove the claim.
- **One explicit type argument.** `@ts-expect-error` on `updateAll<{ title: string }>(…)`; the error is TS2558 (probe in round 1).
- **Block body.** `@ts-expect-error` above `matching.updateAll((p) => {`, which returns `{ title: p.views }`. The error is at the callback's first character, on that line (round 1 error-position probe). Without the codec check, the directive would be unused.
- **Helper.** `draft(): ScalarUpdateValues<TestContract, 'Post'>` returned from the callback, with a `not.toBeAny()` sentinel, imported through `exports/index`.

F5 is resolved.

### Dispatch 2, round 1

Reviewed commit `cd5fb71beedd5`. Gate runs reported by the implementer were trusted and not re-run. I ran probes under F34's execution budget. Each probe file was deleted right after its run. Output is in `wip/d2-probe-*.txt`. Uncommitted dispatch 3 files in the worktree were not read. Running a probe under `test/integration` with `pnpm test` triggers that package's `pretest` workspace build. All 89 tasks were turbo cache hits, so nothing was rebuilt.

**Signature and types.** The `updateAll` and `updateAndCount` signatures, `ScalarUpdateValues` and `ExactUpdateValues` match the spec's text exactly. `ScalarUpdateValues` is exported from `exports/index.ts`; `ExactUpdateValues` is not. Probes confirmed the following:
- An `async` callback, a block body without `return`, `() => undefined`, `() => null` and `() => 'x'` are all rejected at compile time.
- An explicit single type argument fails.
- A helper typed `ScalarUpdateValues<TestContract, 'Post'>`, or `<…, 'public'>`, can be returned from the callback, on a `Collection` and on `orm(...).public.Post` alike.

**Negative type tests.** Each of the eight rejections the done conditions list has a test. Each test has a positive counterpart that differs in the checked property only:
- codec: `title: p.views` against `title: p.title`;
- nullability: `fns.raw … nullable: true` against `invitedById: u.id`;
- enum values: `twoEnums` against `subset`, two contracts that differ only in the value sets;
- raw codec, relation count, plain value, unknown key beside a valid one.

Two of them do not isolate one check, and no change is needed:
- `{ id: u.invitedById }` is rejected by the nullability check and also by the `input` check, because the field's `input` is `number | null | undefined` (`wip/d2-probe-types-4.txt`). The `fns.raw … nullable: true` case in the same test isolates the nullability check, so the test still fails when that check is removed.
- `{ nope: 1 }` alone is rejected by TypeScript's check for a type whose properties are all optional, not only by `ExactUpdateValues`. The "beside a valid one" case isolates `ExactUpdateValues`.

**Error position (coordinator's question 5).** I measured this with `tsc` on 20 shapes (`wip/d2-probe-types-1.txt`, `wip/d2-probe-types-2.txt`):
- Shapes tried: `(p) =>`, `(p, tools) =>`, `(p, { fns }) =>`, `(_p, { fns }) =>`, `({ views }) =>`, `() =>`, expression and block bodies, the wrong codec, a plain value, an unknown key, a callback on its own line, and a call split over several lines. Every shape was tried on `updateAll`, and some also on `updateAndCount`.
- In every case the error is TS2345 at the first character of the callback argument. It is never on `updateAll` or `updateAndCount`.
- The elaborated message names the property and the reason, for example "Types of property 'title' are incompatible … Type '"pg/int4@1"' is not assignable to type '"pg/text@1"'".
- Destructuring the second parameter does not move the error. I could not reproduce the implementer's report.
- One possible source: when the callback starts on the same line as the method, a `@ts-expect-error` above that line covers both positions, so a test cannot tell them apart. The code cannot change the position, because TypeScript does not elaborate into an arrow body whose target is a union of the object form and the callback.

**Consumers of the values (question 1).** From `updateValuesOf` to the rendered statement:
- `mapModelDataToStorageRow` copies values and skips `undefined`.
- The discriminator check in `mappedUpdateRow` tests `!== undefined`, so a marked discriminator is refused with `ORM.FIELD_IMMUTABLE` (unit test).
- `withUpdateDefaults` and `applyMutationDefaults` read only the keys (`mutation-defaults.ts:189`).
- `updateAllGraph`, `addUpdateAll` and `updateRows` read only `Object.keys(set)` before `updateAst`.
- `toParamAssignments` makes a `ParamRef` for every column, and `updateAst` replaces it for a marked value, so no marker reaches the AST, `plan.params`, middleware or the lowered SQL.
- After `updateAst`, the code reads the AST:
  - `Update.checkIfCanRun` refuses a read-back key column whose value is not a `param-ref`.
  - `valuesOf` in `own-values.ts` takes only `param-ref` values.
  - On a contract without `RETURNING`, `rulesFor` returns no rules, so the read-back is a separate `SELECT` by key.
- The count path builds the same graph without includes.
- Annotations are collected from `configure` only.
- Only the callback path creates a marker (`#updateData`), and `UpdateExpression` is not exported.

**Hostile values (F34 probe 1, `wip/d2-probe-entry-out.txt`).** I passed `{ buildAst: () => ColumnRef.of('users', 'email') }`, an object with the marker's `ast()` method plus `buildAst`, and an object with only `ast()` in the object form. The entry points were `updateAll`, `updateAndCount`, single-row `update`, `upsert` (both branches), `create`, `createAll`, a nested relation `updateAll`, a nested `update` and a nested `create`. Every one rendered `$n`; none rendered `"users"."email"`. The same object returned from a callback renders `"users"."email"`, which is the spec's stated behaviour. A string with `'); drop table …; --`, given as a plain value and interpolated into `fns.raw`, was bound and stored verbatim on PGlite and SQLite.

**Callback results at run time (question 3, same file).** The callback runs once.
- A throwing callback throws synchronously from `updateAll()`, and rejects from `updateAndCount()`, as the object form's validation errors do.
- `() => undefined` throws the same `TypeError` ("Cannot convert undefined or null to object") as `updateAll(undefined)`.
- `() => 'ab'` gives `Model "User" has no field "0"`.
- An `async` callback runs as an empty update (only the `SELECT`), exactly as `updateAll(promise)` does. The types reject both, so the callback form is as defined as the object form.

**Real databases (F34 probe 2).**
- *SQLite, with and without `RETURNING`* (`wip/d2-probe-sqlite-out.txt`). These all write and read back correctly: a column copy; `fns.raw` with an interpolated parameter beside a plain value; `updateAndCount`; a single-table variant (`variant('bug')`, reading `severity`); a variant with its own table (`variant('feature')`, setting a base field through `EXISTS (… INNER JOIN features …)`). The parameter numbering is correct (`?1` for the raw value, `?2` for the plain value, then the `WHERE` parameters). A key column set by an expression:
  - without `RETURNING`: `updateAll` throws `ORM.CAPABILITY_MISSING` and `updateAndCount` runs;
  - with `RETURNING`: `updateAll` returns the new key.
  Reading `features.priority` in `SET` fails with "no such column: features.priority", the database error the spec accepts until slice 7.
- *PGlite, both include strategies* (`wip/d2-probe-pg-out.txt`). These all run, with correct parameter order and correct results: `where` with a relation `some()` (an `EXISTS` with its own parameter after the two `SET` parameters) plus `select` plus `include('author')`; a `vector` column copy; `fns.raw` returning `jsonb`; a non-null column into a nullable field; `updateAndCount`. `createPostsCollection`'s contract also has `RETURNING`, so the Postgres probe did not exercise a path without `RETURNING`. SQLite covered it.

**Repository rules.** No code comments, no `any`, and no `as` in production code. The `as unknown as`/`as never` casts are in test files only. No re-export outside `exports/`. The test files have 173 and 145 lines. Test names have no "should". The run-time tests assert whole results with an explicit `select`. The cross-package import of `PostgresContract` from `3-targets/postgres/2-adapter/src` follows five existing tests in the package.

**For later dispatches (not findings now):**
- Dispatch 3:
  - `||` is string concatenation on Postgres and SQLite but logical OR on MySQL, so raw SQL in the MySQL tests needs `CONCAT`.
  - MySQL's affected-row count counts changed rows only, unless the driver asks for found rows. An `updateAndCount` with a column copy that does not change a value may report 0 there; check what the MySQL driver sets before asserting a count.
- Dispatch 4:
  - The JSDoc examples of `updateAll` and `updateAndCount` in `collection.ts` show only the object form. The README section is the planned place for the callback form; say there that the error for a wrong callback is reported on the callback argument (see the error-position paragraph above).
  - Running total 594 lines; the 800 target is reached if dispatches 3 and 4 exceed 206 lines together.

### Dispatch 1, round 3

Reviewed commit `37a94723e43ac` only; it changes the two fragments under `upgrade-instructions/pending/orm-fns-comparison-field-input-type/` and nothing else. Uncommitted dispatch 2 work in the worktree was not looked at. No probe was run in this round, as instructed, and none was needed: the commit has no code, and every claim in it was checked against the code or probes in rounds 1 and 2.

**F1 and F4 are resolved** (evidence under each finding). The text implements the orchestrator's decision as recorded: the agent never edits a call that stops compiling, for a literal and for a wider variable. It reports the call, the value or narrowing it would propose and the change in matched rows, and asks.

**Native Postgres enum column.** The old-result list is still limited to "a column that stores the members as text", so it claims nothing about a native enum column. The "do not edit, report and ask" rule applies to every call regardless of column, so an agent working on a native enum column gets no wrong guidance. What a non-member did there at run time is still unverified, as in round 2. The fragment does not depend on it.

**Dispatch 1 state.** All four findings are resolved. The accessor change, the type tests and both fragments meet dispatch 1's outcome. The branch has 135 changed lines against the parent branch, `projects/` excluded. The notes for dispatches 2 and 4 under round 1 still apply.

### Dispatch 1, round 2

Reviewed commit `492f6dae48e4c`. Gate runs reported by the implementer were trusted and not re-run. No `src/` change in this round. F2 and F3 are resolved, F1 is still open, and F4 is new.

**Probe.** One temporary type test, removed afterwards (`wip/probe-typecheck-4.txt`): the round-2 "no entry" construction with `fieldInputTypes` added fails the new exact assertion, so the test fails when the field gains `input`. The exact assertion also fails for `any`.

**F1.** The removal advice is gone, and the per-function list of old results is right for single values on a column that stores the members as text (`=`/`<>` against a value no row holds; text order for `gt`..`lte`). The new text tells the agent "do not change which rows the query reaches" and "replace a misspelled member when evident". Those contradict each other, and following the second before a write changes the rows written. Details and the wanted change are under F1.

**Native Postgres enum column.** The fragments now limit the old-result list to "a column that stores the members as text" and make no claim about other columns. I did not run a query on a native enum column, so I cannot say what a non-member did there. I expect Postgres to have refused the query with "invalid input value for enum" (a bound parameter compared with an enum column takes the enum type), but this review did not run that. The text as written does not claim otherwise. Once F1 is fixed, the instruction to ask the user covers that column too, so the agent is not left with wrong guidance. The phrase "marks a condition that already ran" is the one place that suggests the old call succeeded; F1 asks for it to be replaced.

**Not filed:** the implementer did not describe rewriting a range comparison as `fns.in`, with the coordinator's agreement. Once F1 is fixed, the ask-the-user rule covers range comparisons, so this needs no change.

**Line count:** 135 changed lines against the parent branch, `projects/` excluded.

### Dispatch 1, round 1

Reviewed commit `69dfbcc654f6c`. Gate runs reported by the implementer were trusted and not re-run.

**Outcome and scope.** The diff delivers dispatch 1's outcome and nothing outside it: `ScalarModelAccessor` in `types.ts` changes exactly as the spec section "The accessor's fields gain the type-only `input` member" writes it, there is no run-time change and no change to comparison methods, one new type test file, and two pending fragments. `VariantAwareModelAccessor` is built from `ScalarModelAccessor`, so variant fields get `input` too, which is what dispatch 2 needs.

**Probes run** (temporary `test/zz-review-probe.types.test-d.ts`, removed; output in `wip/probe-typecheck-{1,2,3}.txt`):

- With the new accessor, `fns.eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in` and `notIn` each reject `'story'` on `Task.type` (also in reversed operand order and from a `where` callback's own `fns`), and `fns.eq` rejects a `string` variable. With an expression of the old shape (`Expression<{ codecId: 'pg/text@1'; nullable: false }>`) all eight accept `'story'`. So the upgrade fragments' list of functions is complete and correct, and "this compiled before and no longer compiles" holds for all of them, not only `fns.eq`.
- No other function in the ORM's `fns` reads `input`: extension operations (`OrmOperation`) do not, and `fns.and`/`fns.or`/`fns.raw` take no field-typed value.
- The first test fails when the accessor change is reverted (the old shape has no `input`; probe error confirmed). The `@ts-expect-error` on `fns.eq(t.type, 'story')` would be unused after a revert, so it fails too. The comparison-method and shorthand tests check behaviour that already existed; the plan asks for them.
- `fns.eq(t.type, user.kind)` infers `Input` as the union of both fields' values (`'bug' | 'epic' | 'feature' | 'admin' | 'regular'`), so the test name's reason is accurate. The same holds for `ne`, `gt` and `in`.

**Upgrade fragments against the README and the skill.** Paths, `changes[]`, the kebab-case id, single-line `summary`, `detection` glob and pattern match the format and the peers in `upgrade-instructions/pending/`. Prose names only `@prisma/orm-postgres/orm-client`, which exists (`packages/9-public/@prisma/orm-postgres/package.json:143`). The detection pattern `(?<![\w$])fns\.(?:eq|ne|gte?|lte?|in|notIn)\(` excludes `myfns.eq(`, matches `tools.fns.eq(`, and does not match `fns.inArray(`. It also matches SQL query builder calls, which this change does not affect; the instructions act on new type errors, so that only costs the agent a look. A destructured `const { eq } = fns` is not detected; acceptable for a candidate filter. The `app` audience is not required by the coverage check (no `examples/` change) but the slice spec requires it.

**For later dispatches (not findings now):**

- Dispatch 2: the polymorphism fixture's `Task.type` and `User.kind` are discriminators on two models, and `updateAll` refuses the discriminator through `WithoutDiscriminator`. The negative type test "a column of another enum" needs a model with two fields of different value unions that are not discriminators, from a generated fixture or an inline `ContractWithTypeMaps`.
- Dispatch 4: the accessor's field type is part of the published declarations, so `pnpm api:update` may change `api.txt` for the packages that republish the ORM client; the "API changes" text must name the `input` member and the stricter `where`. Run `pnpm check:upgrade-coverage --mode pr --prev $(git rev-parse worktree/orm-update-expressions) --head HEAD` against the parent branch, not `origin/main`.

## Orchestrator notes

- 2026-12-01, after the pull request opened: the operator decided against the run-time refusal of a syntax-tree node that investigation A proposed. A condition is a valid value for a boolean column; the `field-conditions` slice makes a field comparison return a typed expression, and this slice's code then accepts it without further change. No code changed. The slice spec's edge-case table and the pull request description say so.
- 2026-12-01, the operator's walkthrough of the pull request. Six changes requested; the implementer made the code changes in `7933501781b85`, `9a5ae4ab4c64a` and `8158929c1511b`, and the orchestrator changed the specs and the plan.
  1. No marker class. `updateAst` renders a value that has a `buildAst` method as SQL, in both forms. The operator reversed the project spec's rule that the object form always binds; the spec's decision, its non-goal line and its done condition are changed, and the unit test for the old rule is removed. This supersedes the reviewer's earlier checks that objects imitating the wrapper are bound.
  2. Accepted calls in the two type-test files assert something specific and no longer `not.toBeAny()`.
  3. A relation's `count()` as an update value is a new slice 11, `relation-count-value`, in the project plan.
  4. The list-column type test uses SQL that produces a list.
  5. No test pins behaviour a later slice of this project changes: the refusals of a relation count, a field comparison and an operation called as a method on a field are removed. No release happens between the slices.
  6. No test and no README text for how a database evaluates `SET`: the swap tests on Postgres and SQLite and the left-to-right test on MySQL and MariaDB are removed, and the README keeps one sentence.
- 2026-12-01, triage of the reviewer's walkthrough round (verdict ANOTHER ROUND NEEDED, findings F8 and F9).
  - F8 is not fixed, and the verdict is overridden for it. The reviewer read the rule from a line the orchestrator wrote wrongly in the slice spec ("no test or README text for limits a later slice removes"). What the operator was told twice, and did not change, is that only the tests go: the README and skill sentences about those limits are true today, are already written, and are rewritten by the slice that removes each limit. The slice spec line is corrected. The reviewer's "your call" list falls under the same answer.
  - F9 is fixed in this commit: the project spec's first decision, two slice spec sentences and the dispatch plan's hand-off check now name the `buildAst` exception.
  - With F9 fixed and no code finding open, the slice is treated as satisfied for this round. The reviewer confirmed the code, the tests, the changed README passages and the list of calls that reach `updateAst`.
- 2026-12-01, after the triage above. CI on the push of the review changes failed in Type Check, Lint and API compatibility, all from changes on `main` after the first rebase: the test client's option `verifyMarker` was renamed `verifyContractSignature`, and nine break records of `@prisma/orm-family-sql` went stale because this pull request changes the `api.txt` lines their fingerprints are taken from. The branch was rebased onto `main` a second time (backup: local branch `backup/update-all-callback-pre-rebase-2`); the implementer renamed the option (`2bd9276312cf2`) and renewed the nine fingerprints (`e3671570e4b96`). CI passed on `e3671570e4b96`: 26 checks passed, 1 skipped.
- 2026-12-01, the operator's second walkthrough, of the changes since the first. One change requested: a test that checks two independent behaviours becomes two tests. The implementer split four tests into eight in `914a64c6f5170`, with no assertion changed. Neither change above went through a reviewer round: the first is a rename and data CI verifies, the second moves tests without changing them.
- A review bot's comment on the pull request reports that a value reading a field of a variant's own table produces an invalid `UPDATE`. That is the known gap slice 7, `variant-field-reads`, closes; the operator had chosen to leave the database error until then. No change.
- 2026-12-01, the review bot's remaining comments, at the operator's instruction. Three changes by the implementer: the `createModelAccessor` break record's reason names the `input` member of the accessor's fields (`579953090fafa`); the README says when the callback runs and where its error surfaces, with two unit tests (`ba1a62840975c`); a live test on MySQL and MariaDB shows `updateAll` refusing a key column set by an expression before any statement (`bd8e6846dc6f8`). The fact checker checked the README sentence against the code and found it correct. Not followed: a test of MySQL's assignment order, which the operator had removed as a test of the database, and the bot's claim that the existing live test depends on that order; it reads the column before assigning it. No reviewer round: tests and one documented sentence, no behaviour change.
