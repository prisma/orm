# Code review: every framework set declared, `pending` removed

Branch `ga-compat-framework-sets` against `bot/ga-compat-open-sets`, at commit 7d1ee7f336. Scope: commits `bd64673eb4` to `7d1ee7f336`.

## Summary

The slice opens most exported sets of values in `packages/1-framework`, declares the rest as closed, input or type parameter, and removes the `pending` status from `pnpm api:sets`. The type changes and the `InternalError` defaults over object unions are sound. The gaps are in our own code that compares an opened string set with `===` instead of switching over it: four places still give a wrong message for a value a later release adds. Two stale records in `orm-postgres/api-breaks.json` and two sets that users pass in, now open, are the other findings.

## What looks solid

- No cast was added in production code to get past a widened type. The one place that needed narrowing (`ActivityRoute.scope` in `sql-runtime.ts`) now names the closed option type instead.
- Every default over a union of objects assigns the kind to `'%future added value'`, so a kind we forget is still a compile error for us. Each default has a test that fails without it. I checked the planner test that mocks `resolveRecordedPath`: the mock replaces the only name `planner.ts` imports from that module, and without the default the planner would return `extensionPathUnsatisfiable` with no invariants instead of rejecting, so the test fails. It passes locally.
- The two lookups keyed by an opened string set use `Object.hasOwn` (`partSpan`) and a `Map` (`answerVerbOf`), and both tests try `constructor` and `toString`.
- `PART_TONES` changed from `satisfies` to a `Record` annotation. I checked with `tsc` that a missing role is still a compile error with the catch-all member in the key type.
- The functions exported for tests (`mapPlannerError`, `mapMarkerCheckFailures`, `spacePathOfRecordedPath`, `planOrigin`, `partSpan`, `refusalReason`, `blockOfAliasBase`, `answerVerbOf`) are exported from source modules only. None reaches any `api.txt`.
- The merge resolution in `orm-family-sql/api-breaks.json` is correct. Commit 7d1ee7f336 kept fingerprint 42da7e04553e5665 for `SqlRuntimeBase`. The base branch's 70d2280b8cfb9ad7 was computed before this branch changed `ActivityRoute.scope`, which `SqlRuntimeBase`'s fingerprint takes in. Computing every record's fingerprint from the committed `api.txt` files gives 42da7e04553e5665, and all 1,814 records match except the four in F03.
- `pnpm api:sets` passes on the committed lists: 295 sets, each open or declared, 207 declarations, none `pending`, none with `recommended`.
- The new reading of properties on an object-type alias (`inlineProperties`) is small, skips `kind`, and has a test for both a plain object and an intersection.

## Findings

### F01 — Two-way comparisons over opened string sets give the wrong message for a new value

Location:

- `packages/1-framework/3-tooling/cli/src/utils/runner-failure-advice.ts` lines 53 and 542 (`FailedCast.reason`)
- `packages/1-framework/1-core/framework-components/src/control/runner-failure-why.ts` lines 36 and 46 (`CheckExpectation.expects`)
- `packages/1-framework/3-tooling/cli/src/utils/cli-errors.ts` line 1256 (`RefResolutionNotFound.grammar`)

Issue: these sets are now open, and the values come from target packages that publish on their own. Each site tests one value with `===` and treats every other value as the remaining named one. A new cast failure reason would be reported as "a value cannot be converted by the database's cast". A new `expects` would be reported as "the database has no X". A new grammar would get the migration-reference fix. ADR 341 says our handling of an open string set is covered by tests, because the compiler cannot check it. In the same function, `failedTypeChangeText`, the conversion branch got a neutral default and a test, but the cast branch did not. The implementer found the sites the compiler reported (switches with no default). Comparisons with `===` compile either way, so they were missed.

Suggestion: in each case, test each named value and give a neutral default. For example, `failedTypeChangeText` returns "The cast of field X failed." for an unknown reason, and `failedPrecheckWhy` leaves out the sentence about the database when `expects` is neither `absent` nor `present`. Add one test per site with an unknown value. Sweep the opened sets for other one-value comparisons that pick wording or behaviour. `MigrationDataLossKind` in `plan-questions.ts` (`lossText`, `consentDescription`) treats an unknown loss as a drop, which is the cautious reading and can stay, but say so in a test.

### F02 — Two sets that users pass in are now open, so a misspelling compiles

Location:

- `packages/1-framework/3-tooling/config-loader/src/orm-section.ts` lines 19–29 (`ConfigSection`), used as a parameter by `requireConfigSections` and `loadConfigForSections` in `src/load.ts` lines 427 and 443
- `packages/1-framework/3-tooling/cli/src/control-api/statements/plan-questions.ts` line 53 (`PlanQuestionVerb`), the type of `PlanAnswer.verb`

Issue: both sets flow both ways. We hand out `ConfigSection` in a diagnostic's `section`, and command authors pass it to `loadConfigForSections(path, sections)`. With the catch-all member, `loadConfigForSections(path, ['migration'])` compiles and silently ignores every diagnostic on the `migrations` section, so the command runs on a config that failed validation. ADR 341 names this exact cost for inputs: "a catch-all member would take away the compiler's check of their spelling". `PlanAnswer.verb` is less risky because `checkAnswers` refuses a verb that its question does not accept, but the typo is still found only at run time.

Suggestion: keep the input positions typed with the named values. For example, give the parameters of `requireConfigSections` and `loadConfigForSections` a closed `KnownConfigSection`, and keep the open `ConfigSection` for what we hand out. Do the same for `PlanAnswer.verb`. If the design pass decides these are inputs, declare them `input` instead.

### F03 — `orm-postgres/api-breaks.json` carries stale duplicate records

Location: `packages/9-public/@prisma/orm-postgres/api-breaks.json` lines 72–99 (`./runtime` `PostgresRuntimeImpl`, constructor, type and value, fingerprint bcb7bc3336efed49) and lines 137–145 (`./serverless` `default`, value, fingerprint 60bfac749b693f9d).

Issue: main renamed `PostgresRuntimeImpl` to `Ea_PostgresRuntimeImpl` and added its own records for the removal (fingerprint e3b0c44298fc1c14) and for `./serverless` `default` (9bd6890cc832c690). The records above were written before that merge. Their fingerprints match nothing in the committed `api.txt`, and each duplicates one of main's records for the same test. `api:compat` does not fail on them, because main's record covers each break, but they are dead entries whose reasons describe a change to an export that no longer exists. A reader of the file cannot tell which record is in force. This branch added the constructor and `./serverless` records; the type and value records came from the base branch.

Suggestion: remove the constructor and `./serverless` records here, and the type and value ones in the base branch's pull request (or here, if that pull request merges first). Add a check that `api:compat` fails on two records for the same path, export and test, so a merge cannot leave such records again.

### F04 — The test for removing `pending` does not try `pending`, and a leftover `recommended` passes

Location: `scripts/public-api/value-sets.test.mjs` lines 329–337; `scripts/public-api/value-sets.mjs` lines 284–289.

Issue: the acceptance criterion is that the check fails on a `pending` entry. The test tries the status `shut`. The code path is the same, so the check works today, but nothing would catch `pending` being put back into `STATUSES`. The check also no longer looks at `recommended`, so an entry that keeps `recommended: "open"` from the old format passes silently and misleads its reader.

Suggestion: use `status: 'pending'` in that test, and fail on any key other than `package`, `type`, `status` and `reason`, with a test.

### F05 — `blockOfAliasBase` is written twice

Location: `packages/2-sql-family/2-authoring/contract-psl/src/psl-named-type-resolution.ts` lines 95–102 and `packages/2-mongo-family/2-authoring/contract-psl/src/type-aliases.ts` lines 208–215.

Issue: the two functions and their tests are identical, and both narrow `TypeAliasBase`, a type the PSL parser owns. When the parser adds a base kind, both copies must change together.

Suggestion: put one copy in `@internal/psl-parser`, next to `TypeAliasBase`, and test it there once.

## Deferred (out of scope)

- Whether PSL `SyntaxKind` and `TokenKind` should be open, when ADR 341 closes the unions of syntax-tree nodes and the declarations close `GreenElement`. That is a choice of a set's kind, which belongs to the system-design pass.
- Records in other packages' `api-breaks.json` that only main or the base branch wrote. F03 covers the duplicates this branch touches.

## Already addressed

No earlier review round of this branch.

| Finding | Fixed in |
| --- | --- |
| — | — |

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: every framework set is declared and none is `pending` | **PASS** | `node scripts/public-api/value-sets.mjs` passes on the committed `api.txt` files: 295 sets, each open or declared. `value-sets.json` has 207 entries, none `pending` and none with `recommended`; 81 are in `@prisma/orm-framework` or `@prisma/orm-toolchain`. The `api.txt` files themselves are not verified here; see AC4. |
| AC2: each opened set's type carries a catch-all member, and named values still autocomplete | **PASS** | Each opened string union adds `(string & {})` or a prefixed template, and each opened object union adds a `'%future added value'` member, so `kind` still narrows. The type tests in `client-activity.types.test-d.ts`, `runtime-middleware.types.test-d.ts` and the SQL and Mongo middleware type tests assert the new types exactly, named values included. Editor completion itself is not tested; it follows from the form ADR 341 chose. |
| AC3a: our code that switches over an opened set has a real default, with a test that fails without it | **WEAK** | Every `switch` and `if` chain over an opened object union has an `InternalError` default with a non-vacuous test (17 test files, all read). Over opened string sets, the four comparisons in F01 have no default and no test. |
| AC3b: no lookup keyed by an opened string set reaches an inherited property | **PASS** | `partSpan` uses `Object.hasOwn`; `answerVerbOf` uses a `Map`. Both tests try `constructor` and `toString`. A search for other constant tables indexed by an opened set's value found only `LIST_CLOSERS` in `psl-parser/src/parse.ts`, whose keys come from our own parser. |
| AC4: `api-breaks.json` records each change and every published package passes `api:compat` | **NOT VERIFIED** | Every record's fingerprint matches the committed `api.txt`, except the four stale records in F03. `api:compat` and `api:check` need a build, which this review did not run, and the branch has no pull request, so there is no CI result. Run it in CI before asking for review. |
| AC5: the check fails on a `pending` entry, and reads unions on properties of an object-type alias | **WEAK** | The new shape is read and tested (`finds a union written on a property of an alias that is an object type or an intersection`). `pending` is refused because it is not in `STATUSES`, but the test uses `shut`, not `pending` (F04). All 26 tests in `value-sets.test.mjs` pass. |

### Summary

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 3 | AC1, AC2, AC3b |
| FAIL | 0 | |
| NOT VERIFIED | 1 | AC4 |
| WEAK | 2 | AC3a, AC5 |

## Round 2

Scope: `git diff 7d1ee7f336 884d7eb402` read as new code, plus ADR 341 and `plan.md` as changed in 72bc5cee3d. Run for this round: the 13 touched test files in five packages (all pass), `node --test scripts/public-api/value-sets.test.mjs` (27 pass), `node scripts/public-api/value-sets.mjs` (295 sets, each open or declared), and `pnpm typecheck` in `@internal/cli` and `@internal/config-loader`, which compile the new `.test-d.ts` files (both pass).

### Summary

Every round-1 finding is fixed in the code. The new defaults each have a test that fails without them. The one exception is `shebangLineFor`, whose default came from opening `ScaffoldRuntime` in this round. `blockOfAliasBase` sits in the right layer and is now a published export.

### What looks solid

- Each new default over an opened string set has a test that fails without it. `failedPrecheckWhy` and `failedPostcheckWhy` are tested with `expects: 'empty'`, where the old ternary said "the database has no …". `refNotFoundFix` is tested with grammar `snapshot`, where the old code gave the migration fix. `castReplacement` and `failedTypeChangeText` are tested with reason `timedOut`, and the test asserts both texts.
- The new `printedPlanCommand` and `printedWayToTarget` tests reach the defaults of `argumentWords` and `targetText`. Each throw message is unique to its default, and without the default the first test returned flags and the second returned nothing.
- `consentDescription` with an unknown loss now has a test that records the cautious reading, as round 1 asked.
- `ConfigSection` and `PlanQuestionVerb` are plain again, and each has a type test whose `not.toExtend` fails to compile if a catch-all member comes back. `answerVerbOf` is a `switch` over the closed union, so a missing verb is a compile error.
- The split-out modules (`planner-error.ts`, `marker-check-failures.ts`, `schema-part-span.ts`, `default-refusal-reason.ts`) are moves with no change to the code, and their callers import them.
- `blockOfAliasBase` in `@internal/psl-parser` sits next to the type it narrows. Both families import it from there, which is the right direction for the layers, and `@internal/utils` was already a dependency.
- The check's unknown-key rule runs before the status rule, and its test proves a leftover `recommended` fails.

### Findings

#### F06 — `shebangLineFor`'s new default has no test

Location: `packages/1-framework/3-tooling/migration/src/runtime-detection.ts` lines 17–18; `packages/1-framework/3-tooling/migration/test/runtime-detection.test.ts`.

Issue: opening `ScaffoldRuntime` added a default that writes `#!/usr/bin/env -S <runtime>`. ADR 341 says our handling of an open set of strings is covered by tests, because the compiler cannot check it. No test passes a runtime other than `node`, `bun` or `deno`. Users can reach this default, because they pass any string to the published `shebangLineFor()`.

Suggestion: add a test, for example that `shebangLineFor('workerd')` returns `'#!/usr/bin/env -S workerd'`. If F10 of the system-design review closes or splits the set instead, drop the default.

#### F07 — Nothing refuses two `api-breaks.json` records for one export and test

Location: `scripts/public-api/records.mjs`.

Issue: round 1's F03 suggested this check, and it was not added. This round's merge left the same kind of duplicate in `@prisma/orm-family-mongo` (`./runtime` `createMongoRuntime` `value`; the caller already knows about it). A reader cannot tell which of the two records applies. `error-codes.mjs` already refuses two records for one code.

Suggestion: in `records.mjs`, fail on two records with the same path, export and test, and add a test for it. Do it here, or record it in this project's plan as follow-up work.

#### F08 — `blockOfAliasBase` is a new published export

Location: `packages/9-public/@prisma/orm-framework/api.txt` line 5026 (`./psl-parser`).

Issue: moving the function into `@internal/psl-parser` and exporting it from its index publishes it through `@prisma/orm-framework/psl-parser`. It must then stay for every 8.x release. The placement is right, because a family outside this repository narrows the same type. But it is an API addition that the pull request should name.

Suggestion: name it in the pull request's `## API changes` section.

### Already addressed

| Finding | Fixed in |
| --- | --- |
| F01 one-value comparisons over opened string sets | 884d7eb402: `switch` with a neutral default in `failedPrecheckWhy`, `failedPostcheckWhy`, `failedTypeChangeText`, `castReplacement` and `refNotFoundFix`, each tested |
| F02 `ConfigSection` and `PlanAnswer.verb` open | 884d7eb402: both plain again, with type tests. See the system-design review's F10 on the receiving side of `PlanQuestionVerb`. |
| F03 stale `orm-postgres` records | 884d7eb402: the records with fingerprints bcb7bc3336efed49 and 60bfac749b693f9d are gone. The suggested duplicate check is F07. |
| F04 test does not try `pending`; leftover `recommended` passes | 884d7eb402: the test uses `pending`; unknown keys fail, with a test |
| F05 `blockOfAliasBase` written twice | 884d7eb402: one copy in `@internal/psl-parser`, tested there |

### Acceptance-criteria verification (round 2)

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: every framework set is declared and none is `pending` | **PASS** | `value-sets.mjs` passes: 295 sets. `value-sets.json` has 208 entries, none `pending`, and no key outside the four allowed. |
| AC2: opened sets carry a catch-all member; named values autocomplete | **PASS** | Unchanged from round 1. The sets opened this round (`MigrationPlanArgument` with a sentinel member, `ScaffoldRuntime` with `(string & {})`) follow the same forms. The closed `StatementActivity.returns` type test asserts the plain union. |
| AC3a: our switches over opened sets have a real default, tested | **WEAK** | Round 1's four sites are fixed and tested. The new `shebangLineFor` default has no test (F06). |
| AC3b: no lookup keyed by an opened string set reaches an inherited property | **PASS** | `partSpan` is unchanged (`Object.hasOwn`, tested with `constructor` and `toString`). `answerVerbOf` no longer looks anything up: it is a `switch` over a closed union. |
| AC4: `api-breaks.json` records each change; `api:compat` passes | **NOT VERIFIED** | The stale Postgres records are gone. `api:compat` needs a build, so this review did not run it. The known Mongo duplicate waits for CI's combined fingerprint. |
| AC5: the check fails on a `pending` entry and reads property unions on object aliases | **PASS** | The test now uses `status: 'pending'` and asserts the message. The test for properties of an object-type alias is unchanged and passes. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 4 | AC1, AC2, AC3b, AC5 |
| FAIL | 0 | |
| NOT VERIFIED | 1 | AC4 |
| WEAK | 1 | AC3a |

## Round 3

Scope: `git diff 72bc5cee3d 124a9faeae`. Run for this round: `pnpm test test/control-api/plan-answer-verb.test.ts` in `@internal/cli` (4 pass), `pnpm test test/runtime-detection.test.ts` in `@internal/migration` (8 pass), `pnpm typecheck` in `@internal/cli` (compiles the `.test-d.ts` files) and in `@internal/sql-contract-psl` (both pass), `node --test scripts/public-api/value-sets.test.mjs` (27 pass) and `node scripts/public-api/value-sets.mjs` (295 sets, each open or declared). No build was run; the `dist` folders read below were built from this change before it was committed.

### Round-2 findings

| Finding | State |
| --- | --- |
| F06 `shebangLineFor`'s default has no test | Fixed: `shebangLineFor('workerd')` returns `'#!/usr/bin/env -S workerd'`. |
| F07 nothing refuses two `api-breaks.json` records for one export | Not addressed in this range. |
| F08 `blockOfAliasBase` is a new published export | Taken the other way: it moved to a new `./type-alias-base` subpath of `@internal/psl-parser` that `@prisma/orm-framework` does not publish. That breaks the family packages (F09). |

### `@prisma/orm-framework`'s published paths

No path was lost. Its `package.json` is unchanged from the base, and still lists `./psl-parser`, `./psl-parser/format`, `./psl-parser/interpret`, `./psl-parser/syntax` and `./psl-parser/tokenizer`. With the root export present, `shell-build.ts` synthesizes no aggregate whether `subpaths` is listed or not, and `./test` was already excluded, so the new list publishes exactly what the base published. `api.txt` loses only the `blockOfAliasBase` line, which this branch added and no release has shipped.

### Findings

#### F09 — The SQL and Mongo family packages import a path the framework does not publish (high)

Location: `packages/0-shared/publish-surface/src/shells.ts` line 317; `packages/2-sql-family/2-authoring/contract-psl/src/psl-named-type-resolution.ts` line 31; `packages/2-mongo-family/2-authoring/contract-psl/src/type-aliases.ts` line 47.

Issue: the two families are bundled in their own shells, `@prisma/orm-family-sql` and `@prisma/orm-family-mongo`. `shell-build.ts` rewrites their import of `@internal/psl-parser/type-alias-base` to `@prisma/orm-framework/psl-parser/type-alias-base` and leaves it external, and `platformEntrypointOf` does not check that the path is published. The built `dist/interpreter-*.mjs` of both families contains that import. From `packages/9-public/@prisma/orm-family-sql`, `import('@prisma/orm-family-sql/contract-psl')` fails with `ERR_PACKAGE_PATH_NOT_EXPORTED`. So every PSL contract load through the published SQL or Mongo packages would fail. A function that another shell imports has to be published by the shell that owns it.

Suggestion: publish it, either by adding `'type-alias-base'` to the `subpaths` list or by exporting it from the package root again, and name it in the pull request's `## API changes` section, as round 2 suggested. Then rebuild and check that both families' `contract-psl` entries import. Also consider making `shell-build.ts` fail when a cross-shell import names a subpath the owning shell does not publish, so this cannot pass a build again.

#### F10 — A misspelt verb from a user's `answerQuestions` is reported as a bug in Prisma (medium)

Location: `packages/1-framework/3-tooling/cli/src/control-api/statements/plan-questions.ts` lines 1059–1063 (`checkAnswers`).

Issue: the new `InternalError` in `answerVerbOf` is right. `checkAnswers` runs first and refuses any verb the question does not list, and every question lists only `rename`, `convert`, `delete` or `allow` (lines 907–987), so that throw is unreachable in this release. But `checkAnswers`' own refusal is reachable from a user's script, and it throws `InternalError`, which `internal-error.ts` defines as "A bug in Prisma 8, not a user error". ADR 341 says a path a user can reach returns an ordinary error. The refusal is on main already, but opening `PlanQuestionVerb` makes it the only check of spelling: `{ verb: 'renme' }` used to fail to compile and now compiles and reaches it. The same holds for the other three refusals in `checkAnswers` (an open answer with nothing that plans again, the wrong number of answers, and text `validate` rejects), which also come from the caller's callback.

Suggestion: make `checkAnswers`' refusals ordinary errors (`structuredError` with a dotted code), keep `answerVerbOf`'s `InternalError`, and add a test that a misspelt verb gives the user-facing error.

### Acceptance-criteria verification (round 3)

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: every framework set is declared and none is `pending` | **PASS** | `value-sets.mjs` passes: 295 sets. `value-sets.json` has 207 entries, none `pending`, and only the keys `package`, `type`, `status` and `reason`. The check does not see sets reached only through an unexported type's property (system-design review F15). |
| AC2: opened sets carry a catch-all member; named values autocomplete | **PASS** | `PlanQuestionVerb` gains `(string & {})`, and its type test asserts the whole union with the four named verbs. |
| AC3a: our switches over opened sets have a real default, tested | **PASS** | `shebangLineFor`'s default and `answerVerbOf`'s default are each tested and fail without the default. |
| AC3b: no lookup keyed by an opened string set reaches an inherited property | **PASS** | `answerVerbOf` looks up a `Map`; its test tries `constructor` and `toString`. |
| AC4: `api-breaks.json` records each change; `api:compat` passes | **NOT VERIFIED** | The new records for `AnswerPlanQuestions`, `PlanAnswer`, `PlanQuestion`, `PlanQuestionVerb` and `DbUpdateOptions` match the change. `api:compat` needs a build, which this review did not run. Separately, the built family packages do not load (F09). |
| AC5: the check fails on a `pending` entry and reads property unions on object aliases | **PASS** | Unchanged from round 2. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 5 | AC1, AC2, AC3a, AC3b, AC5 |
| FAIL | 0 | |
| NOT VERIFIED | 1 | AC4 |
| WEAK | 0 | |

## Round 4

Scope: `git diff 774b6e294e 1a975e1dff` (a0c26c7148, 1eb3cc85ae, and the merge of the base, 1c4467f51d). Run for this round: `pnpm test test/platform-entrypoints.test.ts` in `@internal/publish-surface` (7 pass), `pnpm test test/control-api/db-update.test.ts` in `@internal/cli` (28 pass), `pnpm api:sets` (295 sets, each open or declared), `pnpm check:error-reference` (fails, F11), and `platformEntrypointOf('@internal/language-server')` through `tsx`. No build was run.

### Round-3 findings

| Finding | State |
| --- | --- |
| F07 nothing refuses two `api-breaks.json` records for one export | Still open. `@prisma/orm-family-mongo` still has two records for `./runtime` `createMongoRuntime` `value`: a `break` (fingerprint 4c77d3503c79ba65) from this branch and an `allowed` one (f3fddee26aa84067) from the base. It is the same case as the two `prisma7PostgresBinding` pairs, and should be settled from CI's output in the same way. |
| F09 the families import a path the framework does not publish | Fixed. The `subpaths` list is gone from `@internal/psl-parser`'s mapping, so every export except `./test` ships; `@prisma/orm-framework`'s `package.json` gains only `./psl-parser/type-alias-base`, and `api.txt` gains the `blockOfAliasBase` line under it. The new build check (below) would have refused the old state. |
| F10 a misspelt verb reported as a bug in Prisma | Fixed. All four refusals in `checkAnswers` now throw `errorPlanAnswerInvalid` (`MIGRATION.PLAN_ANSWER_INVALID`, an `ActionableCliError` with `why`, `fix`, a next action and `meta`), and `answerVerbOf` keeps its `InternalError`. The new test passes `backfill` and `toString` as verbs and asserts the code and that nothing is applied. Two gaps remain: F11 and F13. |

### The shell-build check

It is correct for the case it was written for. `platformEntrypointOf` now returns `published`, computed the same way the build decides what to publish: an excluded subpath (`./test`) is never published, and a listed `subpaths` must name it. The test asserts `[true, false, true, false]` for `cli/control-api`, `cli/standalone`, `psl-parser/type-alias-base` and `psl-parser/test`; putting the old `subpaths` list back makes the third value `false`, so the test fails without the fix. The cost is one regular-expression test and one array lookup per `@internal/` import the bundler resolves, which is nothing beside the build. Gaps in F12.

### The merge

Nothing was lost or doubled by the merge. Every record the base added since the merge base (ff2d53a709) is in the result; that is only the two `prisma7PostgresBinding` records in `@prisma/orm-target-postgres`. Every record this branch had is kept. The records that came from the base and are not in the result all have the same export and test in the result with this branch's newer fingerprint. The only doubles are the expected `prisma7PostgresBinding` pairs and the older `createMongoRuntime` pair (F07). ParadeDB: `value-sets.json` has no entry for `@prisma/orm-extension-paradedb`, its `api-breaks.json` and `api.txt` are deleted, and `removed-packages.json` records the package.

### Findings

#### F11 — `MIGRATION.PLAN_ANSWER_INVALID` is missing from the error reference, so CI fails (high)

Location: `docs/reference/error-reference.md`; `packages/1-framework/3-tooling/cli/src/utils/cli-errors.ts` lines 931–944.

Issue: `pnpm check:error-reference` prints "error-reference is missing 1 of 439 known codes: MIGRATION.PLAN_ANSWER_INVALID" and exits 1. CI runs it (`.github/workflows/ci.yml` line 150). Users who call the control API have no page that says what the code means.

Suggestion: add a `### MIGRATION.PLAN_ANSWER_INVALID` entry beside `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION`: what raised it (a programmatic `answerQuestions` callback returned too few or too many answers, left one open with nothing that plans again, used a verb the question does not list, or text its `validate` rejects), that nothing was applied, how to fix it, and the payload (`questions` and `answers`, or `question`, `verbs` and `answer`).

#### F12 — The new check misses packages that are bundled but not published, and declaration files (medium)

Location: `packages/0-shared/publish-surface/src/platform-entrypoints.ts` lines 24 and 51–54; `packages/0-config/tsdown/shell-build.ts` lines 386–425.

Issue: two ways remain for a shell to name a path its owner does not publish.

1. `OwningShell` does not carry a package's `published: false`. `platformEntrypointOf('@internal/language-server')` returns `published: true` for `@prisma/orm-toolchain/language-server`, which the toolchain shell does not publish. No other shell imports it today, so nothing is broken now, but a later import would pass the build and fail at load, as F09 did.
2. `rewriteInternalModuleNames` rewrites `import("@internal/...")` and `declare module` in `.d.mts` files without looking at `published`. A type that names an unpublished path passes the build, and the user's compiler cannot resolve it.

Also, the throw in `crossShellRewritePlugin` has no test; the unit test covers only the `published` value.

Suggestion: carry `published` into `OwningShell` and treat `published: false` as unpublished for every subpath; make the declaration rewrite throw the same `ShellConfigError` for a cross-shell path that is not published; add a test of `rewriteInternalModuleNames` with an unpublished path (it is already exported and tested in `orm-target-postgres/test/internal-module-names.test.ts`).

#### F13 — Two of the four refusals have no test, and a design doc still says they throw `InternalError` (low)

Location: `packages/1-framework/3-tooling/cli/test/control-api/db-update.test.ts`; `docs/architecture docs/subsystems/7. Migration System.md` line 970.

Issue: tests cover the wrong number of answers and a verb the question does not list. No test covers an answer left open with nothing that plans again, or text the question's `validate` rejects. The Migration System doc still says such a callback "is a bug in the caller and throws `InternalError`".

Suggestion: add the two tests, asserting the code and `meta`; change the doc's sentence to name `MIGRATION.PLAN_ANSWER_INVALID`.

#### F14 — Two MongoDB records repeat their first sentence (low)

Location: `packages/9-public/@prisma/orm-family-mongo/api-breaks.json`, the `./contract-ts` and `./contract-ts/contract-builder` records for `buildMongoContractFromDefinition`.

Issue: each reason says "A MongoDB contract now refuses a field, relation or PSL enum named __proto__ (prisma/orm#31185)." at its start and again at its end. The text came from the base, and 1eb3cc85ae carried it into the renewed records.

Suggestion: drop the second copy when the records are next renewed.

### Acceptance-criteria verification (round 4)

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: every framework set is declared and none is `pending` | **PASS** | `pnpm api:sets` passes: 295 sets. No entry is `pending`, and none names a removed package. Sets on types that are not exported are moved to a later slice (system-design review F16). |
| AC2: opened sets carry a catch-all member; named values autocomplete | **PASS** | Unchanged from round 3. |
| AC3a: our switches over opened sets have a real default, tested | **PASS** | Unchanged. |
| AC3b: no lookup keyed by an opened string set reaches an inherited property | **PASS** | Unchanged; the new test also passes `toString` as a verb and gets the user-facing error. |
| AC4: `api-breaks.json` records each change; `api:compat` passes | **NOT VERIFIED** | The merge lost no record (see above). `api:compat` needs a build. Three exports have two records each, to be settled from CI's output: `createMongoRuntime` and the two `prisma7PostgresBinding` paths. CI's error-reference step fails (F11). |
| AC5: the check fails on a `pending` entry and reads property unions on object aliases | **PASS** | Unchanged. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 5 | AC1, AC2, AC3a, AC3b, AC5 |
| FAIL | 0 | |
| NOT VERIFIED | 1 | AC4 |
| WEAK | 0 | |

## Round 5

Scope: `git diff 1a975e1dff 0b5161e19c` (bd8f1c23f0, a plan section, and 0b5161e19c, the fixes for round 4). Run for this round: `pnpm test test/platform-entrypoints.test.ts` in `@internal/publish-surface` (7 pass), `pnpm test test/internal-module-names.test.ts` in `@prisma/orm-target-postgres` (6 pass), `pnpm test test/control-api/db-update.test.ts` in `@internal/cli` (30 pass), `pnpm check:error-reference` (passes: all 439 codes), `pnpm api:sets` (295 sets, each open or declared), and `pnpm typecheck` in `@internal/publish-surface` (passes). The `@repo/tsdown` type check waited behind other sessions on the shared lock and was stopped, so it is not verified here. No build was run.

### Round-4 findings

| Finding | State |
| --- | --- |
| F07 two `api-breaks.json` records for one export | Still open, unchanged: `createMongoRuntime` in `@prisma/orm-family-mongo` and the two `prisma7PostgresBinding` paths in `@prisma/orm-target-postgres`. To be settled from CI's `api:compat` output. |
| F11 `MIGRATION.PLAN_ANSWER_INVALID` missing from the error reference | Fixed. The entry lists the four refusals `checkAnswers` makes, in words that match its messages, and the payload matches the two `meta` shapes it passes (`questions` and `answers`; `question`, `verbs` and `answer`). Both functions it names take the callback and are published in `./cli/control-api`. The check failed without the entry in round 4 and passes now. |
| F12 the build check misses packages bundled but not published, and declaration files | Fixed for imports of another shell. `OwningShell` carries `published`, and `isPublishedSubpath` returns `false` for such a package. `crossShellImportOf` holds the rule, the bundler's `resolveId` and `rewriteInternalModuleNames` both use it, and the throw now has tests. Each new test fails without its fix: without the `owner.published` line `platformEntrypointOf('@internal/language-server').published` is `true`, and without the change to the declaration rewrite `import("@internal/language-server")` is rewritten without a throw. One case remains, for a shell's own paths (F16). |
| F13 two refusals untested, and the Migration System doc names `InternalError` | Fixed. The new tests leave the first answer open beside an `allow`, and answer `user.nickname` with text `user.email`; both assert the code, the `meta` that `checkAnswers` builds, and that nothing ran. The doc sentence now names `MIGRATION.PLAN_ANSWER_INVALID` and all four cases. |
| F14 two MongoDB records repeat their first sentence | Fixed for the two `@prisma/orm-family-mongo` records; only the reason changed, not the fingerprint. Four more records have the same fault (F15). |

### Nothing published changed by accident

0b5161e19c touches no `package.json`, `api.txt` or `value-sets.json`. The only caller of `platformEntrypointOf` is the shell build, so the new `published: false` case changes what the build refuses and nothing it emits. `@internal/language-server` is imported only by `@internal/cli`, which the same shell (`@prisma/orm-toolchain`) owns, so the stricter check refuses nothing that exists today. Built declarations in the main checkout (from 28 November) contain no reference to `@prisma/orm-toolchain/language-server`.

### Findings

#### F15 — Four MongoDB target records repeat a sentence (low)

Location: `packages/9-public/@prisma/orm-target-mongo/api-breaks.json`, the `MongoMigrationRunner` records (`./target` and `./target/control`, `type` and `value`, fingerprint c2359c379e4a57c5).

Issue: each reason says "A schema difference's cause can now be `database-capabilities-not-provided` … (prisma/orm#31218)." twice. The base does not have these records; this branch wrote them. It is the same fault as F14, which was fixed in only one package.

Suggestion: drop the second copy in all four. A sweep over every `api-breaks.json` for a sentence repeated inside one reason finds only these four.

#### F16 — A declaration can still name its own shell's unpublished path (low)

Location: `packages/0-config/tsdown/shell-build.ts` lines 421–433.

Issue: in a `.d.mts`, `rewriteInternalModuleNames` sends a same-shell reference to `publicSpecifier(...).id` without looking at `published`. For JavaScript that is right, because the shell bundles its own code. For a declaration it is not: the reference becomes a self-reference through the shell's `exports` map, so `import("@internal/language-server")` in the toolchain's declarations becomes `@prisma/orm-toolchain/language-server`, which the user's compiler cannot resolve. Nothing does this today.

Suggestion: in the declaration rewrite, throw `ShellConfigError` for any target that is not published, same shell or not, and add a test with a same-shell unpublished path.

### Acceptance-criteria verification (round 5)

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: every framework set is declared and none is `pending` | **PASS** | `pnpm api:sets` passes with 295 sets; none `pending`. Sets on types that are not exported are slice 1c. |
| AC2: opened sets carry a catch-all member; named values autocomplete | **PASS** | Unchanged since round 3. |
| AC3a: our switches over opened sets have a real default, tested | **PASS** | Unchanged. |
| AC3b: no lookup keyed by an opened string set reaches an inherited property | **PASS** | Unchanged; `toString` as a verb still gets `MIGRATION.PLAN_ANSWER_INVALID`. |
| AC4: `api-breaks.json` records each change; `api:compat` passes | **NOT VERIFIED** | `api:compat` needs a build. The three doubled records (F07) are still to be settled from CI. The error-reference step now passes. |
| AC5: the check fails on a `pending` entry and reads property unions on object aliases | **PASS** | Unchanged. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 5 | AC1, AC2, AC3a, AC3b, AC5 |
| FAIL | 0 | |
| NOT VERIFIED | 1 | AC4 |
| WEAK | 0 | |

## Round 6

Scope: `git diff 0b5161e19c 48e9ed415e -- . ':!**/api.txt'`: the merge of main, 4bfb3dc41a, and the answers to CI and the outside review (4f8b4b82b9, 84db550f0c, 4c1c6a959d, 48e9ed415e). Run for this round, each under the shared lock: the `runWorker` test in `scripts/public-api/api-compat.test.mjs` (passes), `test/schema-diff.types.test-d.ts` in `@internal/framework-components` (passes, no type errors), `test/cache-open-sets.test.ts` in the cache middleware (passes), `test/platform-entrypoints.test.ts` in `@internal/publish-surface` (7 pass). No build was run. CI's `API compatibility` job for 48e9ed415e was still running when this round was written; the IPC version of the job has not yet finished a CI run.

### Round-5 findings

| Finding | State |
| --- | --- |
| F07 two `api-breaks.json` records for one export | Fixed for `createMongoRuntime` (one record per path now). Still open for `prisma7PostgresBinding` in `@prisma/orm-target-postgres`; see F18. |
| F15 four MongoDB target records repeat a sentence | Fixed in 4bfb3dc41a, and four more records with a doubled #31218 sentence were fixed in this round's commits. A sweep over every `api-breaks.json` finds no reason that repeats a sentence. |
| F16 a declaration can still name its own shell's unpublished path | Not changed; `shell-build.ts` is untouched since round 5. Nothing does this today. |

### What looks solid

- Sending the job over IPC fixes `spawn E2BIG`, and the new test fails without it: a 4 MB job on the command line gives "the worker could not run: spawn E2BIG", which does not match `/^@prisma\/huge: /`.
- Spot-check of the 97 removed `NodeMismatchExplanation.cause` records, by the lines each export's fingerprint takes in. 77 reach `NodeMismatchExplanation` only (through `explainMismatch`), whose `cause` is again `'differs' | 'possibly-equivalent'`, the same as the release's `MismatchExplanation`. The other 18 reach the `MismatchExplanation` union only as a parameter (`issueLabel(issue)`, `schemaCheckWhy(issues)`, `classifySqlDiffIssue(issue)`, `SchemaSubjectClassifierCapable`'s methods, `SchemaDiff`'s constructor, `SqlSchemaVerifierBase`), where a wider type breaks no caller. The exports that read the union as output kept their records, rewritten. I found no removal that looks wrong; CI's run is the final check.
- The rewritten reasons say what changed and what to do: "MismatchExplanation, which gains a member whose cause is '%future added value' … needs a default branch", and for `Activity`, that code narrowing to a client activity "must also exclude it". The doubled #31218 sentence in four records is gone.
- `MismatchExplanation`: narrowing on `'database-capabilities-not-provided'` reaches `notProvided`, and the type test would fail if `NodeMismatchExplanation.cause` were open again, because `notProvided` would not exist on the narrowed type. Our readers have a real default: `verification.ts` treats any cause other than `possibly-equivalent` as a real difference, and `runner-failure-why.ts` and line 157 compare for one value only.
- `ArgTypeKind` closed: the reason is true. Each of the 17 kinds is built by one combinator in `psl-parser/src/attribute-spec/`, and the binder's `tryBindExpression` has a case for every kind, with no default. The language server reads kinds the same way.
- Cache middleware: the hyphen rule is the one ADR 271 records ("Kinds the runtime defines, in every family, never contain a hyphen"; the runtime rejects a client kind without one). `onActivity` only ever receives a `ClientActivity`, so only the end side needs the rule. The test fails without the fix: the old check let `connection` through and stored `[1]`.
- Publish-surface: the two new cases cover both sides of `subpath === '' ? '.' : subpath`: `@internal/cli`, whose `subpaths` include `.`, and `@internal/sql-contract-prisma7`, whose `subpaths` are only `provider`.

### Findings

#### F17 — A worker's reply larger than about 1 MB is lost, and the job reports a misleading cause (medium)

Location: `scripts/public-api/compat-worker.mjs` line 41 (`thread.on('exit', () => process.disconnect())`).

Issue: `process.send` returns before the reply is written. When the thread exits, `process.disconnect()` closes the IPC channel, and a reply still queued is dropped. The child then exits with code 0, and `runWorker` reports "the worker stopped with exit code 0 before it reported", which points at a crash rather than at the channel. Reproduced on this machine with the real `runWorker`: a reply of 2 MB was lost in two runs of three, and of 20 MB in three of three. A small stand-in child lost a reply of 100 KB. A large package's result holds its breaks and recorded entries, and `orm-framework`'s records file alone is 240 KB, so a real result can reach these sizes. On CI's Linux the threshold differs, so the job may fail on some runs and not others.

The `disconnect` is not needed: without it the same stand-in delivered 100 KB and 20 MB and exited on its own, because `process.once('message')` stops holding the channel after the job arrives.

Suggestion: drop the `exit` handler, or disconnect in the callback of `process.send`. Add a test whose reply is large, for example a job whose name is 2 MB, asserting that the reply arrives.

#### F18 — `prisma7PostgresBinding` keeps a record that no longer matches, and the one that does omits this branch's change (low)

Location: `packages/9-public/@prisma/orm-target-postgres/api-breaks.json`, the records for `./target` and `./target/prisma7-binding`.

Issue: each path has two records. The `SyntaxKind` record carries fingerprint 7343d31159699c36, which the committed `api.txt` no longer gives; it gives c5c22dec6f4a00ce, which the `pg_search` record from main carries. So the job uses the `pg_search` record, whose reason does not mention that `SyntaxKind` is now open, and the `SyntaxKind` record is never used. Main's ff2d53a709 resolved the same situation for MongoDB by keeping one record per export.

Suggestion: remove the two 7343d31159699c36 records, and add the `SyntaxKind` sentence to the reason of the two c5c22dec6f4a00ce records.

#### F19 — The new upgrade entry reaches extension authors only, and its detection misses some hooks (low)

Location: `upgrade-instructions/pending/open-sets-of-values/extension/instructions.md`.

Issue: the summary is accurate. Every type it names gained the catch-all member or `(string & {})` since 8.0.0-rc.25, and the advice to exclude `'%future added value'` before reading `contentHash` is right. Two gaps:

1. Applications write middleware too. Earlier middleware changes shipped in the app guide (`middleware-hooks-are-activity-hooks`, `orm-annotations-on-the-call`), and the changelog shows app code with `async activityEnded(activity, result, ctx)`. There is no app entry, so an application's own middleware gets no guidance.
2. Detection matches only `activityStarted(`, `activityEnded(` and `activityFinalized(`. The summary also names `ActivityContext.mode` and `.scope`, which `intercept.onQuery`, `intercept.onActivity`, `onRow` and `beforeEncode` read; a file that only switches over `ctx.scope` in `onQuery` is not found. A hook written as a property (`activityEnded: async (`) is not found either.

Suggestion: add the same change to an `app/instructions.md` in the same fragment, and widen the pattern, for example `\b(?:activity(?:Started|Ended|Finalized)|onQuery|onActivity|onRow|beforeEncode)\s*[:(]`.

### Acceptance-criteria verification (round 6)

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: every framework set is declared and none is `pending` | **PASS** | Unchanged; `ArgTypeKind` and `NodeMismatchExplanation.cause` are now declared `closed`, with reasons that match the code. |
| AC2: opened sets carry a catch-all member; named values autocomplete | **PASS** | `MismatchExplanation` gains a `'%future added value'` member; the type test asserts the four causes exactly and that narrowing reaches `notProvided`. |
| AC3a: our switches over opened sets have a real default, tested | **PASS** | The cache's end-side rule is tested and fails without the fix. Our readers of a mismatch cause have a real default (above). |
| AC3b: no lookup keyed by an opened string set reaches an inherited property | **PASS** | Unchanged. |
| AC4: `api-breaks.json` records each change; `api:compat` passes | **NOT VERIFIED** | The IPC version of the job has not finished a CI run. F17 can make it fail for a reason that is not a break; F18 leaves a record unused. |
| AC5: the check fails on a `pending` entry and reads property unions on object aliases | **PASS** | Unchanged. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 5 | AC1, AC2, AC3a, AC3b, AC5 |
| FAIL | 0 | |
| NOT VERIFIED | 1 | AC4 |
| WEAK | 0 | |
