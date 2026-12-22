# Manual QA — operation-results (slice 3 of orm-update-expressions)

> **Be the user.** You are an application author, and then an extension author, who upgrades from `v8.0.0-rc.28` and calls operations on ORM fields. You write the code a user would write, read what TypeScript and Postgres answer, and follow the upgrade instructions as written.
>
> **Out of scope of this script.** Re-running the slice's type tests, unit tests and integration tests, the mutation checks, `pnpm api:check`, the upgrade coverage check and the whole integration suite. CI and the code review own those.
>
> **Spec:** `projects/orm-update-expressions/slices/operation-results/spec.md`
> **Plan:** `projects/orm-update-expressions/slices/operation-results/plan.md`
> **PR:** not opened yet.

The spec's done conditions have no ids. This script numbers them in the order of the spec's section "Slice-specific done conditions": DC-1 type tests of both result kinds, DC-2 unit tests of the run-time result, DC-3 Postgres integration test, DC-4 a comparison on a value result and `where` refusing a value result, DC-5 a value result as an update value, DC-6 `api:check` and upgrade coverage, DC-7 the whole integration suite, DC-8 the size limit.

## Table of contents

| # | Scenario | What it proves | Isolation | Covers |
|---|---|---|---|---|
| 1 | Write a search feature with operations on fields | An application author can filter, chain, order and update with operation results, and the SQL is what they would expect | workspace | DC-3, DC-4, DC-5 |
| 2 | Upgrade application code written for rc.28 **(judgement)** | Each kind of code that stops compiling gives an error a reader can act on, and the app instructions lead to code that compiles | workspace | DC-1, DC-4, DC-6 |
| 3 | Run the detection patterns on the code of scenario 2 **(negative control)** | The patterns find the lines they claim to find and are silent on the rewritten code | workspace | DC-6 |
| 4 | Upgrade an extension's collection method **(judgement)** | An extension author learns from the extension instructions whether their code changes, including the case TypeScript does not report | workspace | DC-2, DC-6 |
| 5 | Read the README as a new user **(judgement)** | The README sentences on operation results are true and enough to write scenario 1 without the spec | read-only | (durable doc) |
| 6 | Exploratory: operation results where the script did not look **(exploratory)** | Probe positions and combinations nobody enumerated | workspace | (no DC; charter) |

> Scenarios marked **(negative control)** plant a violation, observe the gate fire, then restore. Scenarios marked **(judgement)** require runner evaluation against an explicit oracle that no test can easily assert. Scenarios marked **(exploratory)** are time-boxed charters with no scripted steps.
>
> The **Isolation** column tells the runner how to schedule the scenario: `workspace` scenarios write scratch files into the working tree and run one after another in this worktree; `read-only` needs no isolation.

## Pre-flight

1. Work inside this worktree only. `git status --short` is empty before you start.
2. `pnpm build` has run on the current head.
3. Scratch files go to `test/integration/test/sql-orm-client/` with the prefix `zz-qa-`. A file `zz-qa-N.test.ts` runs against PGlite; a file `zz-qa-N.test-d.ts` is type-checked. Run one from inside the package: `cd test/integration && pnpm test test/sql-orm-client/zz-qa-N.test.ts`. Never run the whole integration suite; a hook refuses it.
4. Take the setup of a scratch test from `test/integration/test/sql-orm-client/extension-operations.test.ts`: `withCollectionRuntime`, `seedUsers`, `seedPosts`, `createPostsCollection`, and `runtime.resetExecutions()` with `runtime.executions.map((plan) => plan.sql)` to read the SQL that was sent. The fixture has `Post.title` (text, not nullable), `Post.embedding` (vector, nullable), `Post.views`, and `UserTag.note` (text, nullable).
5. The state of the last release is read with `git show v8.0.0-rc.28:<path>`.
6. From the run of 2026-12-08: `PRISMA_SKIP_PRETEST_BUILD=1` before `pnpm test` skips the build of 92 packages that the test script starts; Vitest drops `console.log` output of a passing test, so write what you want to read to a file under `wip/`; a hook refuses a direct `tsc` call, so read types through `pnpm typecheck` in the package or through a `.test-d.ts` file.

## Scenario 1 — Write a search feature with operations on fields

**What you're proving from the user's seat:** a developer-journey smoke. An application author writes a small search feature in one sitting: filter by a predicate operation, filter by a comparison on a value operation, chain an operation on an operation result, order by a rank, and store a headline with an update. CI runs each call in isolation; nobody has written them together the way a feature does.

**Covers:** DC-3, DC-4, DC-5

**Isolation:** `workspace`

**Oracle:** the "At a glance" block of the slice spec for what compiles and what each expression's type is; for the SQL, what a Postgres user would write by hand for the same query: each operation appears once, each user value is a bound parameter (`$n`), and no value appears in the SQL text.

**Preconditions:**

- Pre-flight done.

### Steps

1. Write `zz-qa-1.test.ts` with one test that seeds two users and four posts with distinct titles and views, and then runs, reading the SQL of each:
   - `posts.where((p) => p.title.ilike('%orm%')).select('id', 'title').all()`
   - `posts.where((p) => p.title.fullTextRank(websearchToTsquery('orm')).gt(0.01)).orderBy((p) => p.title.fullTextRank(websearchToTsquery('orm')).desc()).select('id', 'title').all()`
   - `posts.where((p) => p.title.fullTextHeadline(websearchToTsquery('orm')).ilike('%<b>%')).select('id', 'title').all()`
   - `posts.where((p, { fns }) => fns.and(p.title.ilike('%orm%'), p.title.fullTextRank(websearchToTsquery('orm')).gt(0.01))).select('id').all()`
   - `posts.where({ id: 1 }).select('id', 'title').updateAll((p) => ({ title: p.title.fullTextHeadline(websearchToTsquery('orm')) }))`
   - the same queries on `UserTag.note`, the nullable field, with one tag whose note is `NULL`.
2. Use a search string that contains a quote and a semicolon, such as `o'rm; drop table posts`, in one `ilike` and one `websearchToTsquery`.
3. Run the file and print the rows and the SQL of each call.
4. In an editor or with a `.test-d.ts` file, read the type TypeScript gives each expression above.

### What you should see

- Every call compiles without a cast or an annotation and returns the rows a reader of the query expects, including no row for the `NULL` note where SQL gives `NULL`.
- The SQL of each call: look at whether the operation is rendered once, whether the comparison is around it, and whether every user value is a parameter.
- The types: a predicate result and a comparison on a value result read as an expression of `pg/bool@1` with `nullable: false` on `title` and `nullable: true` on `note`; a value result reads as a `CodecField`. Judge whether the type a user sees on hover is legible or an expansion of many lines.

### Failure modes (anything matching these = a finding the runner will classify)

- A call from the list needs a cast, an annotation or a different spelling to compile.
- Rows that differ from what the query says, or an error from Postgres.
- A user value in the SQL text.
- A type on hover that a user could not read or that contradicts the spec.

### Restore

Remove `zz-qa-1*`. `git status --short` is empty.

## Scenario 2 — Upgrade application code written for rc.28

**What you're proving from the user's seat:** a re-enactment of the upgrade. The slice breaks code on purpose; what a user meets is a TypeScript error and a page of instructions. Only a reader can judge whether the two together lead to the fix.

**Covers:** DC-1, DC-4, DC-6

**Isolation:** `workspace`

**Oracle:** `upgrade-instructions/pending/typed-operation-results/app/instructions.md`, read as someone who has not seen the spec. For "it compiled before": the types at `v8.0.0-rc.28`.

**Preconditions:**

- Pre-flight done.

### Steps

1. Write `zz-qa-2-before.test-d.ts` with code as a user of rc.28 would have written it, one block per kind in the spec's "What stops compiling":
   - `where((p) => p.title.ilike('%x%').not())`
   - a helper `const matches: AnyExpression = p.title.ilike('%x%')`, and a function with a parameter typed `AnyExpression` that receives a predicate result
   - `where((p) => p.title.fullTextRank(q).gt(0.1).not())`
   - `const conds = [p.title.ilike('%a%')]; if (flag) conds.push(t.note.ilike('%b%')); return and(...conds);` and the same with a relation filter pushed
   - a type assertion that `fns.and(p.title.ilike('%a%'), p.title.fullTextMatches(q))` is `nullable: true`
2. Confirm from the tag that each block compiles at `v8.0.0-rc.28`: read the return types of `ilike`, of a comparison on an operation result and of `OrmLogicalFunction` there.
3. Run the type check on this branch and copy each error message.
4. For each error, open the app instructions, find the entry that applies without using the spec, and apply its rewrite in a copy `zz-qa-2-after.test-d.ts`.
5. Run the type check on the copy.

### What you should see

- One error per block. Look at each message: does it name the method or the type in a way that points to the entry in the instructions?
- For each block, an entry whose summary a reader would recognize from the error, with a rewrite that applies as written.
- The rewritten file compiles.
- The instructions do not mention an annotation with `ComparisonMethods<...>`, in either direction. That is the operator's decision and not a finding.

### Failure modes

- A block that still compiles, or a block for which no entry applies.
- A rewrite that does not compile as written, or an import path in a sample that does not exist.
- An entry whose text contradicts what the code does.
- An error message so far from the entry's wording that a reader would not connect them; say which one and what wording would have helped.

### Restore

Keep both files for scenario 3; that scenario removes them.

## Scenario 3 — Run the detection patterns on the code of scenario 2

**What you're proving from the user's seat:** a negative control of the detection patterns in the front matter of the two instruction files, and of the patterns of slice 2 that this slice's entries rely on. An upgrade agent finds the places to change with these patterns before the compiler runs.

**Covers:** DC-6

**Isolation:** `workspace`

**Oracle:** each entry's own claim of what it finds, in `upgrade-instructions/pending/typed-operation-results/app/instructions.md` and in `upgrade-instructions/pending/field-conditions/app/instructions.md`.

**Preconditions:**

- Scenario 2 completed; its two files exist.

### Steps

1. Take each `matches` pattern from the front matter of the two app fragments.
2. Run each over `zz-qa-2-before.test-d.ts` and over `zz-qa-2-after.test-d.ts` with a script that uses JavaScript regular expressions, as the upgrade tooling does (`node -e`, not `grep`).
3. Write a table: pattern, lines found in the before file, lines found in the after file.

### What you should see

- Each block of the before file that an entry claims to detect is found by a pattern of this slice or of slice 2.
- The blocks the instructions say have no pattern (the inferred array) are found by none, as stated.
- In the after file, a hit is either absent or one the instructions warn about.

### Failure modes

- A line an entry claims to detect that no pattern finds.
- A pattern that hits rewritten code without the instructions saying so.
- A pattern that does not run as a JavaScript regular expression.

**Coverage boundary:** this proves the patterns on the spellings of scenario 2. It does not prove them on other spellings, such as a call split over several lines or a result held in a variable before `.not()` is called.

### Restore

Remove `zz-qa-2-*`. `git status --short` is empty.

## Scenario 4 — Upgrade an extension's collection method

**What you're proving from the user's seat:** an extension author has code that calls an operation on a field of the model accessor inside a collection method, as pgvector's `nearest` does in `packages/3-extensions/pgvector/src/core/nearest-collection-method.ts`. Their operation declarations do not change. The question a reader has is "do I have to do anything?", and one case fails only at run time.

**Covers:** DC-2, DC-6

**Isolation:** `workspace`

**Oracle:** `upgrade-instructions/pending/typed-operation-results/extension/instructions.md`, read by someone who knows their extension and not this project.

**Preconditions:**

- Pre-flight done.

### Steps

1. Read the extension instructions once from top to bottom. Write down, before you look at any code, what you believe an extension author must change.
2. Read `nearest-collection-method.ts` and decide from the instructions alone whether it needs a change. Then check: `git diff origin/main...HEAD -- packages/3-extensions/pgvector` is empty and its tests pass (`pnpm --filter @internal/extension-pgvector test`).
3. Write `zz-qa-4.test.ts`: a function, as an extension would have it, that takes the model accessor of `Post`, calls `p.embedding.cosineDistance(v).lt(0.5)`, and reads `.left` of the result through a cast via `unknown`, as the pgvector accessor tests did before this slice. Run it and read the failure.
4. Find the sentence in the instructions that covers this case and apply it.

### What you should see

- The instructions say in their first paragraphs that operation declarations do not change and which extension code is affected.
- Your answer for `nearest-collection-method.ts` from the instructions alone is "no change", and the diff and the tests agree.
- The scratch test fails at run time with no compile error; look at what the failure says. The instructions name this case and how to search for it, and the rewrite with `buildAst()` passes.

### Failure modes

- A reader concludes from the instructions that operation declarations must change, or cannot tell.
- The run-time-only case is not findable in the instructions from the failure a user sees.
- A sample that names a package an extension author cannot import.

### Restore

Remove `zz-qa-4*`. `git status --short` is empty.

## Scenario 5 — Read the README as a new user

**What you're proving from the user's seat:** a read of the durable document. The README of the ORM client is what a user reads; the spec is not.

**Covers:** (durable doc)

**Isolation:** `read-only`

**Oracle:** the code on this branch, as scenario 1 observed it, and the slice spec's "The type of an operation method".

**Preconditions:**

- Scenario 1 completed; its observations are the facts to compare with.

### Steps

1. Read `git diff origin/main...HEAD -- packages/3-extensions/sql-orm-client/README.md`, then each changed sentence in its section.
2. For each changed sentence, name the observation of scenario 1 or the spec sentence that supports it.
3. Read the surrounding section once as a user who wants to write scenario 1's feature.

### What you should see

- Each changed sentence is supported.
- The section says what a predicate operation returns, what a value operation returns, when each is nullable, and that an operation result can be an update value, without a reader needing the spec.

### Failure modes

- A sentence that the observations contradict, or that says less than a user needs to write the feature.
- A sentence left from before the slice that now contradicts a changed one.

## Scenario 6 — Exploratory: operation results where the script did not look

**Charter.** Explore operation results on the integration fixture for 30 minutes to discover positions and combinations in which a result behaves differently from a field of the same codec, a type that says one thing while the run-time value does another, or an error a user could not act on.

**Covers:** (no DC; surfaces unknowns)

**Isolation:** `workspace`

**Time budget:** 30 minutes. Stop when the time is over even if you have ideas left; log them as candidate scenarios.

**Starting points, not a list to complete:** a predicate result inside a relation filter (`p.comments.some((c) => c.body.ilike(...))`); an operation result in an include refinement, in `groupBy` and `having`, in `distinct`, in `cursor()`; an operation result as a value in `updateFirst`, in a relation's `updateAll` callback and in the object form of `updateAll`; a value result returned from `where` (read the compile error); a chain three operations deep on a nullable field; an operation result as an argument of another field's comparison (`p.views.gt(p.title.fullTextRank(q))`); pgvector's `nearest` after a `where` with an operation.

**Notes capture:** write what you tried, the SQL or the error, what surprised you, and anything that looked wrong that you cannot yet name. Remove every scratch file; `git status --short` is empty.

## Scenarios deliberately not in this script

| Done condition | Why it's not a manual-QA scenario |
|---|---|
| DC-1, DC-2, the mutation checks of the nullability rule | Type tests and unit tests; the reviewer ran the mutations. Scenario 2 touches DC-1 only for the errors a user reads. |
| DC-6, `pnpm api:check` and `pnpm check:upgrade-coverage` | CI gates over the committed tree. Scenarios 2 to 4 cover what the gates cannot: whether the instructions are right. |
| DC-7, the whole integration suite | Run once by the operator at slice close; a hook refuses it in an agent session. |
| DC-8, the size limit | A count of the diff, measured by the orchestrator after each dispatch. |
| PostGIS operations against a database | No PostGIS is available on this machine. Their unit tests run in CI. |

## Sign-off coverage map

| Done condition | Scenario(s) covering it |
|---|---|
| DC-1 | 2 (errors a user reads); otherwise CI — see "Scenarios deliberately not in this script" |
| DC-2 | 4 (the run-time value an extension reads); otherwise CI |
| DC-3 | 1 |
| DC-4 | 1, 2 |
| DC-5 | 1 |
| DC-6 | 2, 3, 4 |
| DC-7 | (operator; not manual-QA scope) |
| DC-8 | (orchestrator; not manual-QA scope) |
