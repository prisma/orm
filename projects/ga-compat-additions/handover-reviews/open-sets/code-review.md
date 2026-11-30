# Code review: open and closed sets of values

Branch `ga-compat-open-sets` against `ga-compat-additions` (commits 4d2067c465, 37c2f3e723, 184b3ba023). The slice is requirement 1 of `projects/ga-compat-additions/spec.md`.

## Summary

The check, its declarations file and the type changes are in place and green, but opening `SqlBuiltinKind` silently breaks the contract view types migration authors use, and the check does not see the most common shape of `kind` union in our packages (a union of inline object types), so "every exported set is declared" is not yet true.

## What looks solid

- The check is small, uses only Node built-ins, reads the committed `api.txt` that `api:check` already ties to the build, and reports each problem with the fix to make. `node scripts/public-api/value-sets.mjs` passes with 215 sets, and `scripts/public-api/value-sets.test.mjs` passes (13 tests).
- Stale entries, entries for an open set, an unknown status and a missing reason each fail, and each has a test.
- The type test compiles real TypeScript and asserts which lines fail, including the useful negative case that a `kind: string & {}` member loses narrowing while the `'%future added value'` sentinel keeps it.
- Our message maps keep their completeness. I checked that `Readonly<Record<'a' | 'b' | (string & {}), V>` still requires the keys `a` and `b`, so `INDEX_SHAPE_MESSAGES` in both Mongo packages still fails to compile when a known rule has no message. The `?.`/`??` fallbacks are what `noUncheckedIndexedAccess` needs, not casts.
- Runtime behaviour is unchanged apart from the new fallback wording. `relationalNodeGranularity` and `postgresDiffSubjectGranularity` still use `Object.hasOwn` before the lookup and throw the same `InternalError` for an unknown kind; `postgresNodeGranularity` now falls back to the relational map instead of returning `undefined`, which is an improvement.
- `SqlMigrationRunnerErrorCode` and `MongoMigrationRunnerErrorCode` use `` (`MIGRATION.${string}` & {}) ``, which still fits the framework's `MigrationRunnerFailure.code: `MIGRATION.${string}``; `SqlPlannerConflictKind` still fits the framework's `kind: string`.
- Every set outside the framework domain has a status other than `undecided`; the 107 `undecided` entries are all in `packages/1-framework` (I checked the 25 under `@prisma/orm-toolchain` against their source files).

## Findings

### F01: Opening `SqlBuiltinKind` empties `view.entries` and lets any key through on the contract views

- **Location:** `packages/2-sql-family/1-core/contract/src/contract-view.ts` line 17; the type it flows into is `packages/1-framework/1-core/framework-components/src/ir/contract-view.ts` lines 31–42.
- **Issue:** `SqlBuiltinKind` is not a set users branch on. It is the `TBuiltinKinds` argument of the framework's `SingleNamespaceView` and `NamespacedEntities`, which use it in two ways that `(string & {})` breaks:
  - `entries` is built from `Exclude<keyof TEntries, TBuiltinKinds | …>`. Every literal key such as `'policy'` is assignable to `string & {}`, so every pack-contributed kind is excluded and `view.entries` (SQLite) and `view.namespace.<schema>.entries` (Postgres) become `{}`. The doc comments in `sqlite-contract-view.ts` and `postgres-contract-view.ts` show `view.namespace.public.entries.policy.X` as the way to reach RLS policies.
  - The mapped type `[K in TBuiltinKinds]` gains a string index signature, so `view.tabel.users` compiles (as `Record<string, never>`, or "possibly undefined" under `noUncheckedIndexedAccess`) instead of being an error.
  I reproduced both with the exact framework type definitions and `SqlBuiltinKind` as now written: `open.entries.policy` fails with "Property 'policy' does not exist on type '{}'", and `open.tabel.users` is accepted. These views are what `PostgresMigration` and the SQLite migration hand to migration authors (`MigrationContractViews<PostgresContractView<End>>`). No test catches it: the view type tests only assert that `table` and `valueSet` are absent from `entries`, which an empty `{}` satisfies, and the fixtures have no pack-contributed kind. The compat check records `SqlBuiltinKind` itself as a break but cannot see that the generic view types changed meaning.
- **Suggestion:** Revert `SqlBuiltinKind` to `(typeof SQL_BUILTIN_KINDS)[number]` and declare it in `value-sets.json` (`closed` or `not-cases`, with the reason that it parameterises the view and a new built-in kind changes the view's shape, which is a major change anyway). Add a type test with a contract that carries a pack kind, asserting `view.entries.<kind>` keeps its type and that `view.<unknown>` is a compile error. Before opening any other set, check whether it is used as a type argument, in `Exclude`/`Extract`, or as the key set of a mapped type; I found no other case in this diff (`LockConflict` goes through `Extract`, which is unaffected).

### F02: The check does not recognise unions of inline object types, generic aliases or `keyof` sets

- **Location:** `scripts/public-api/value-sets.mjs` lines 24, 93–133.
- **Issue:** Requirement 1 covers "a union of objects told apart by a `kind`". The check only counts a member as an object when it is a name of a class or interface with a `kind` property. A member written inline, such as `{ readonly kind: 'conflict'; … }`, matches no branch of `shapeOfMembers`, so the whole union is silently treated as not a set. In the committed `api.txt` files there are 129 type aliases whose first member is an inline object with a literal `kind`; outside the framework and toolchain that is 12 in `orm-family-mongo`, 14 in `orm-family-sql`, 4 in `orm-target-postgres`, 2 each in `orm-target-mongo`, `orm-target-mysql` and `orm-target-sqlite`, and 1 in `orm-postgres`. Examples: `BuildRefusal` (the union this branch adds default branches for), `ApplyScopeResult`, `FieldOwner`, `JsonPathStep`, `LoweredParam`, `FullTextIndexProblem`. None is declared, and none is open. Three smaller gaps of the same kind:
  - `ALIAS` (`^type ([A-Za-z_$][\w$]*) = `) does not match a generic alias, so `type DiscriminatorRefusal<Key> = { readonly kind: 'list'; } | …` and `SharedTableRefusal<ForeignKey>` are never read; a member such as `Foo<T>` also makes the whole union "not a set".
  - `keyof typeof X` is not resolved: `GeneratedIdColumnAlias = keyof typeof generatedIdColumnAliases` in `@prisma/orm-family-sql` is a five-value string set the check never sees.
  - A `null` member is not dropped the way `undefined` is (probe: `status: 'applied' | 'pending' | null` is not found). No published type has this shape today.
  I confirmed each with `findValueSets` on hand-written lines; all return no set.
- **Suggestion:** Treat an inline member whose text starts with `{` and has a top-level `kind: '<literal>'` as an object member (and `kind: '%future added value'` as the open form, which already matches). Accept `type Name<…> = ` in `ALIAS`, and treat a member `Name<…>` by its base name. Resolve `keyof typeof X` from the `const X: { … }` line, as `constValues` already does for `(typeof X)[keyof typeof X]`. Drop `null` with `undefined` for properties. Then declare or open the sets this finds. Add a `findValueSets` test for each shape.

### F03: Sets that users only pass in were opened, which removes their typo check

- **Location:** `packages/3-targets/0-shared/type-implementations/src/temporal-text.ts` lines 5–10; `packages/2-sql-family/1-core/contract/src/codec-json-type.ts` line 6; `packages/3-targets/postgres/1-target/src/core/server-version-range.ts` lines 6–7.
- **Issue:** The docs give these the `not-cases` status ("a set users only pass in … may gain values without a break"), and `LockStrength` is declared closed for the same reason ("the catch-all member would accept any text"). Three inputs were opened instead:
  - `TemporalTag` is the parameter of `temporalToText` and a field of each Temporal codec's identity. No user code receives one: error metadata already types it as `string`. Now `temporalToText(value, 'Temporal.Instnat')` compiles and refuses every value at run time.
  - `JsonType` is what a codec author declares as `jsonType`. Now `jsonType: 'date'` compiles, but `isJsonType` rejects it at run time, so `isPostgresCodecDescriptor` (`codec-descriptor.ts` line 267) no longer recognises the descriptor and `declaredJsonType` returns `undefined`. A compile error became a run-time surprise.
  - `PostgresVersion` now accepts any number while its doc comment still says "A PostgreSQL version Prisma 8 supports". Its one use, `satisfies Record<PostgresVersion, …>`, still works.
- **Suggestion:** Restore the closed unions for `TemporalTag` and `JsonType` and declare them `not-cases` with the reason that users pass them in. For `PostgresVersion`, either declare it `not-cases`, or keep it open and change the doc comment to say the named versions are the supported ones and a later release may add more. Revert the matching `api-breaks.json` entries.

### F04: `returningRefusal` writes "undefined" for a statement it has no article for

- **Location:** `packages/3-targets/mysql/1-mysql/2-adapter/src/core/sql-renderer.ts` lines 53–59, 211–212.
- **Issue:** `ReturningStatement` is now open, and `ARTICLED_STATEMENT[statement]` is `string | undefined`, but the template literal uses it without a fallback. A new statement kind gives "MySQL cannot return the rows undefined writes". This is the one lookup over an opened set in our code without the sensible default the acceptance criteria ask for; the Mongo message maps in the same diff do have one.
- **Suggestion:** `ARTICLED_STATEMENT[statement] ?? \`a ${statement}\``, as the Mongo refusals do, with a unit test like `refusal-errors.open-sets.test.ts`.

### F05: The type test covers only the plain string catch-all, on a made-up type

- **Location:** `scripts/public-api/value-sets.test.mjs` lines 191–227.
- **Issue:** The acceptance criteria say a `never` check over an open set fails to compile and the named values still autocomplete. The test proves the first for `(string & {})` and the sentinel `kind`. The branch also ships `` (`MIGRATION.${string}` & {}) `` and `(number & {})`, which the docs recommend, and neither is compiled in the test. Nothing checks autocomplete. The test also matches errors by source line, and the `switch` and its `never` assignment are on one line, so any other error on that line would also pass.
- **Suggestion:** Add the template and number forms to the compiled source, put each `never` assignment on its own line and match those lines, and add one completion check with `ts.createLanguageService(...).getCompletionsAtPosition` that the named literals of an open string set are offered.

### F06: Two entries for the same set are accepted

- **Location:** `scripts/public-api/value-sets.mjs` lines 175–199.
- **Issue:** `declared` is a `Set`, so two entries with the same package and type, even with different statuses, produce no problem (probe: `Code` declared both `closed` and `not-cases` passes). With 194 entries edited by hand, a duplicate with a conflicting status and reason is an easy mistake that leaves the file contradicting itself.
- **Suggestion:** Report a key seen twice, and add a test.

## Deferred (out of scope)

- Framework-domain sets (107 entries, including `EmitFailureCode`, the spec's own example) stay `undecided` by design until we agree whether this work may change `packages/1-framework`. Not a defect in this slice.
- Unions of literals written inline in function parameters and return types (for example `statusForMigrationHash(): 'applied' | 'pending' | null`) are not read. The spec scopes the requirement to exported types, and the second commit extended it to properties only; whether return types count is a scope question for the system-design pass.

## Already addressed

None. This is the first review round of this slice.

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: every open set's type carries a catch-all member and the named values still autocomplete | **WEAK** | Every set the check reports as open carries `(string & {})`, `(number & {})` or the template form (read in the diff and `api.txt`). Autocomplete is not tested (F05). `SqlBuiltinKind`'s catch-all is wrong for its use (F01), and `TemporalTag`/`JsonType` should not be open (F03). |
| AC2: a `never` exhaustiveness check over an open set fails to compile, proven by a type test | **WEAK** | `value-sets.test.mjs` compiles a program and asserts the `never` lines fail for `(string & {})` and the sentinel `kind`. The template and number forms the branch ships are not compiled (F05). |
| AC3: our own code that switches over an opened set has a sensible default branch, not a cast | **WEAK** | Both `differenceWording` functions return the raw name in `default`, both `INDEX_SHAPE_MESSAGES` lookups fall back to wording by rule name, and `RecordedCall.event` uses `FieldEvent`; tests `refusal-errors.open-sets.test.ts` and `refusal-diagnostics.open-sets.test.ts` assert the fallback messages (I ran both: 3 tests pass). No casts were added. `returningRefusal` has no fallback (F04). |
| AC4: the check, run in CI, fails on an undeclared exported set | **FAIL** | Runs in the `Lint` job as `pnpm api:sets` after `api:check`. A unit test proves it fails on an undeclared union of literals or of named `kind` declarations. It does not see unions of inline object types, generic aliases or `keyof` sets, so 37 undeclared sets outside the framework and toolchain pass today (F02). |
| AC5: the check fails on an undeclared union written on a property | **PASS** | `PROPERTY` reads `class|interface X, … property p: 'a' \| 'b'`; the test "finds a union of literals written on a property, once per type" asserts found, open, de-duplicated across paths and ignores non-exported types. Gap for `\| null` noted in F02; no published instance. |
| AC6: the check fails on a stale or wrong `value-sets.json` entry | **PASS** | Tests assert failure for an entry naming no exported set, an entry for an open set, an empty reason and an unknown status. Duplicates are not caught (F06). |
| AC7: each type change is recorded in its package's `api-breaks.json` and `api.txt` is refreshed | **PASS** | For every changed `api.txt` line in the six packages, a record with the same path and export exists, except `PostgresVersion`, which is new since `8.0.0-rc.25` and needs none. Façade packages carry the transitive records. Not reproduced locally: this worktree's `dist` still has the old `SqlBuiltinKind`, and a build is not allowed here, so CI's `api:check` and `api:compat` are the evidence that the lines and fingerprints match the build. |

### Summary

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 3 | AC5, AC6, AC7 |
| FAIL | 1 | AC4 |
| NOT VERIFIED | 0 | |
| WEAK | 3 | AC1, AC2, AC3 |

## Round 2

Reviewed at commit b0266c40ef. `node scripts/public-api/value-sets.mjs` passes with 281 sets; `node --test scripts/public-api/value-sets.test.mjs` passes (19 tests). Run under the shared lock: `sql-renderer.open-sets.test.ts` in the MySQL adapter (1 test passes), `refusal-errors.open-sets.test.ts` in the Mongo contract builder (2 tests, no type errors), and `pnpm typecheck` in `packages/2-sql-family/1-core/contract` (passes, which checks the new `.test-d.ts`). TypeScript behaviour was checked by compiling small files with TypeScript 5.9.3.

### Summary

Every round-1 finding is fixed. The new sentinels keep a user's narrowing on `kind` working and never reach a value we build, but the default branches added to our own switches take away the compile error we used to get when a kind is added without a case, and most of them are untested. The check still misses two member shapes, so a few refusal unions are undeclared.

### What looks solid

- Narrowing works with a sentinel that carries members: compiled, `if (r.kind === 'b') r.reason` narrows, and in the remaining branch only the sentinel's members are read. No code constructs a `'%future added value'` value, so the sentinel cannot appear in a message we produce from our own data.
- `PslFullTextIndexProblem` excludes the sentinel, and `FULL_TEXT_INDEX_PROBLEM_CODES` is still a `Record` over the remaining kinds, so a new full-text problem kind still fails to compile there until it has a code.
- `MarkerSwapFailure`'s consumers (`mongo-runner.ts` `updateMarker`, `control-instance.ts`) fall through to the "storage hash moved" result, which is a reasonable answer for a swap that failed for a reason they do not know.
- `ActivityRoute.scope` as `ActivityContext['scope']` is the same type as before (`'connection' | 'runtime' | 'transaction'` in the framework's `api.txt`), so it is no break and needs no record.
- The completion test uses a real language service and asserts the named literals are offered; the `never` assignments are each on their own line and matched exactly.

### Findings

#### F07: The default branches hide a case we forget to add

- **Location:** `packages/2-mongo-family/2-authoring/contract-ts/src/refusal-errors.ts` lines 113–116 and 662–665; `packages/2-mongo-family/2-authoring/contract-ts/src/build-refusals.ts` lines 289–292; `packages/2-mongo-family/2-authoring/contract-psl/src/refusal-diagnostics.ts` lines 214–217 and 553; `packages/3-targets/postgres/1-target/src/core/full-text-index-definition.ts` lines 106–107.
- **Issue:** Before this commit these six functions switched over a closed union and returned a value, so adding a kind without a case failed to compile ("Function lacks ending return statement"). With the sentinel and a `default`, a new kind compiles. In `refusalDiagnostic`, `validatorDiagnostic` and `validatorRefusalKey` it then throws `InternalError` at run time; in `describeFullTextIndexProblem` it gets the generic wording. `refusalError`'s default reads `refusal.reason`, which fails to compile only when the new kind lacks `reason`, so its protection is partial. The defaults also disagree on one path: `build-contract.ts` line 114 calls `validatorRefusalKey` before any error is worded, so a new `MongoContractRefusal` kind throws `InternalError` there and the graceful default in `validatorRefusalError` is never reached.
- **Suggestion:** In each default, assert that only the sentinel is left, which keeps the compile error for our own code and still gives users the open type. Compiled: with an unhandled kind `'new'`, the assignment below fails with "Type '"new" | "%future added value"' is not assignable to type '"%future added value"'".

  ```ts
  default: {
    const future: '%future added value' = refusal.kind;
    return contractError('CONTRACT.ARGUMENT_INVALID', `… "${future}" …`, { meta: { reason: future } });
  }
  ```

  Then decide once whether a kind of a later release is an internal error or worded generically, and make `validatorRefusalKey` and `validatorRefusalError` agree.

#### F08: The new default branches are untested, and the shared-table refusals have none

- **Location:** the defaults in F07; `refusal-errors.ts` lines 29–37 (`codecRefusalError` fallback); `packages/2-sql-family/2-authoring/contract-ts/src/merge-tables.ts` lines 274–331; `packages/2-sql-family/2-authoring/contract-psl/src/interpreter.ts` lines 2341–2393.
- **Issue:** No test reaches any default added in this commit, nor the `codecRefusalError` fallback; the only new runtime test is for `returningRefusal`. `SharedTableRefusal` gained the sentinel, but both of its consumers are `if` chains that treat every kind other than the two foreign-key kinds as an unscoped index: an unknown kind gets `CONTRACT.UNSCOPED_INDEX_ON_STI_VARIANT` (or the PSL diagnostic of the same name) with an empty column list. That is not the sensible default the acceptance criteria ask for.
- **Suggestion:** Give both shared-table consumers an explicit branch for the unique and index kinds and a default worded from `kind` and `variant`, guarded as in F07. Add one test per default, built as `refusal-errors.open-sets.test.ts` is.

#### F09: The check still misses `kind` written as a union and members written as an intersection

- **Location:** `scripts/public-api/value-sets.mjs` lines 82–89 (`inlineKind`) and 141–164.
- **Issue:** `inlineKind` accepts a member only when its `kind` is one literal, and a member that does not start and end with a brace matches no branch, so the whole alias is skipped. Probes `type R = { kind: 'x' | 'y'; … } | { kind: 'z' }` and `type R = ({ kind: 'x' } & W) | { kind: 'z' }` both return no set. In the committed lists this leaves undeclared, outside the framework: `GeneratorCallRefusal` (`@prisma/orm-family-sql`, a refusal union, which the doc says is open), `SqlObjectNaming` (`@prisma/orm-family-sql`), `MongoFieldRewriteMeta` (`@prisma/orm-family-mongo`) and `MysqlSqlToken` (`@prisma/orm-target-mysql`); and in the framework `EnumMemberProblem`, `WrittenForm`, `MigrationStatementJson`, `MigrationSubject` and `MigrationSubjectJson`. A third gap has no instance today: an alias such as `type S = 'a' | 'b' | null` is skipped, because `null` and `undefined` are dropped only from property unions.
- **Suggestion:** Read a `kind` that is a union of literals as that many values; read a member `({ … } & Name)` by its inline part; drop `null` and `undefined` from alias members as from properties. Add a `findValueSets` test for each, then decide the sets they find.

#### F10: One case of the contract-view type test passes with the bug it guards against

- **Location:** `packages/2-sql-family/1-core/contract/test/contract-view.builtin-kinds.test-d.ts` lines 16–20.
- **Issue:** With the open `SqlBuiltinKind`, `entries` is `{}`, so `view.entries.polcy` is still an error and the `@ts-expect-error` is still satisfied. Only the first case fails on the regression. Round 1 also asked for the other half of the bug, that a misspelt built-in kind such as `view.tabel` is an error; with the open form it compiled.
- **Suggestion:** Replace the second case with `// @ts-expect-error` on `view.tabel`, which fails only with the closed form.

#### F11: The `recommended` rules are partly untested

- **Location:** `scripts/public-api/value-sets.mjs` lines 231–242; `scripts/public-api/value-sets.test.mjs` lines 222–249.
- **Issue:** The test covers a missing `recommended` and `pending` outside the framework. It does not cover a `recommended` value outside the four allowed, or `recommended` on a status other than `pending`, which each have their own branch.
- **Suggestion:** Add both to the pending test.

### Deferred (out of scope)

- How the framework-domain sets are finally decided waits on agreeing whether this work may change `packages/1-framework`, as in round 1.

### Already addressed

| Finding | Fixed in | How |
| --- | --- | --- |
| F01 `SqlBuiltinKind` empties `view.entries` | b0266c40ef | Reverted to the closed form, declared `type-parameter`, type test added (see F10). |
| F02 inline object unions, generic aliases, `keyof` sets, `null` on properties | b0266c40ef | All four read, each with a `findValueSets` test. Remaining shapes in F09. |
| F03 inputs opened | b0266c40ef | `TemporalTag`, `JsonType`, `PostgresVersion` back to plain unions and declared `input`; their `api-breaks.json` records removed. |
| F04 `returningRefusal` writes "undefined" | b0266c40ef | `?? \`a ${statement}\``, with `sql-renderer.open-sets.test.ts`. |
| F05 type test covers one form | b0266c40ef | Template and number forms compiled, each `never` on its own line, completion checked. |
| F06 duplicates accepted | b0266c40ef | Reported, with a test. |

### Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: every open set's type carries a catch-all member and the named values still autocomplete | **PASS** | Every set the check reports open carries `(string & {})`, `(number & {})`, a template `& {}` or the sentinel. The test asks a language service for completions on an open string set and asserts `a` and `b` are offered. Sentinel members not shared by every kind are a design point (system-design F13), not a missing catch-all. |
| AC2: a `never` check over an open set fails to compile, proven by a type test | **PASS** | The compiled program asserts exactly four `never` lines fail (string, template, number, sentinel), that narrowing on `kind` works with the sentinel and fails with `kind: string & {}`, and that the template keeps its prefix. |
| AC3: our own code that switches over an opened set has a sensible default branch, not a cast | **WEAK** | Defaults exist in every switch over an opened union and no casts were added. None of the defaults added in this commit is tested; the shared-table consumers word an unknown kind as an unscoped index; the defaults no longer catch a kind we forget (F07, F08). |
| AC4: the check, run in CI, fails on an undeclared exported set | **FAIL** | It fails on every shape it reads, with tests. It does not read a `kind` written as a union or a member written as an intersection, so nine exported sets are undeclared and pass, four outside the framework, one of them a refusal union (F09). |
| AC5: the check fails on an undeclared union written on a property | **PASS** | As in round 1, and `null` is now dropped like `undefined`, with the test "drops null and undefined from a property union". |
| AC6: the check fails on a stale or wrong `value-sets.json` entry | **PASS** | Tests assert failure for an entry naming no set, an entry for an open set, no reason, an unknown status, two entries for one set, `pending` outside the framework and `pending` without `recommended`. Two `recommended` branches are untested (F11). |
| AC7: each type change is recorded in its package's `api-breaks.json` and `api.txt` is refreshed | **PASS** | The newly opened unions (`BuildRefusal`, `MongoContractRefusal`, `FieldBsonTypeRefusal`, `MarkerSwapFailure`, `SharedTableRefusal`, `FullTextIndexProblem`) and the exports that carry them have records; the records for the reverted sets are gone. `ActivityRoute.scope` changed text but not type, so it needs none. Not reproduced against a build here (no full build allowed); CI's `api:check` and `api:compat` are the evidence. |

#### Summary

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 5 | AC1, AC2, AC5, AC6, AC7 |
| FAIL | 1 | AC4 |
| NOT VERIFIED | 0 | |
| WEAK | 1 | AC3 |

## Round 3

Reviewed at commit a23bc23197 (fixes in f54062a7bf). `node scripts/public-api/value-sets.mjs` passes with 291 sets; `node --test scripts/public-api/value-sets.test.mjs` passes. Run under the shared lock: `refusal-errors.open-sets.test.ts` in the Mongo contract builder (5 tests), `refusal-diagnostics.open-sets.test.ts` in the Mongo PSL interpreter (2), `interpreter.sti-open-refusal.test.ts` in the SQL PSL interpreter (1), `merge-tables.open-refusal.test.ts` in the SQL contract builder (1), `open-sets.defaults.test.ts` in the Postgres target (2), all passing; `pnpm typecheck` in `packages/2-sql-family/1-core/contract` passes. `pnpm typecheck` in the Mongo contract builder fails here only because `@internal/mongo-contract`'s `dist` predates this branch (its `.d.mts` files have no sentinel), and a build is not allowed on this machine; CI's typecheck is the evidence for that package. TypeScript claims were checked by compiling small files.

### Summary

Every round-2 finding is fixed. Each default over an opened union of objects keeps a forgotten kind a compile error, and each is tested. Two small problems remain: five defaults word a kind the same release can never produce instead of treating it as a bug, and one break record does not mention a type change it covers.

### What looks solid

- The guard works in both forms used. Compiled with an unhandled kind `'new'`, `const later: '%future added value' = v.kind` fails with "Type '"new" | "%future added value"' is not assignable", and `v.kind satisfies '%future added value'` fails with "does not satisfy the expected type".
- `validatorRefusalKey` returning `undefined` is handled by every caller. Its one caller, `build-contract.ts`, puts it on the `validator` refusal, whose `key` is now `RefusalKey | undefined`. The only code that reads `key` across all kinds, `refusalAtWrittenPositions`, uses `?.`. Every other read of `key` is after narrowing to a kind whose key is defined, so the compiler would reject a read of `undefined`. `validatorRefusalKey` is not exported from any public package. The Mongo PSL interpreter's `validator` case reads the inner refusal, not the key.
- The shared-table consumers now handle `unique` and `index` explicitly and word any other kind by variant, in both the TypeScript builder and the PSL interpreter, and the PSL interpreter no longer looks up a constraint site for a kind that has none.
- `GeneratorCallRefusal`'s sentinel carries `phase` and `generator`, which every kind has, and its records cover `GeneratorCallRefusal`, `GeneratorCallsResult` and `generatorCallsFor` at both paths.
- The check reads `kind` written as a union, members written as intersections, and `null` on aliases, with a test, and now finds `GeneratorCallRefusal`, `SqlObjectNaming`, `MongoFieldRewriteMeta`, `MysqlSqlToken` and the five framework sets round 2 named.
- The contract-view type test now asserts `keyof View['entries']` is exactly `'policy'`, which fails with the open form, where `entries` is `{}`.

### Findings

#### F12: Five defaults word a kind the same release cannot produce

- **Location:** `packages/2-mongo-family/2-authoring/contract-ts/src/refusal-errors.ts` lines 35–38, 114–121, 667–674; `packages/2-sql-family/2-authoring/contract-ts/src/merge-tables.ts` lines 313–320; `packages/2-sql-family/2-authoring/contract-psl/src/interpreter.ts` lines 2369–2376.
- **Issue:** ADR 341 says "a path the same release cannot reach throws `InternalError`". Every producer of these refusals is in the same published package as its consumer (`@prisma/orm-family-mongo` bundles `@internal/mongo-contract` and `@internal/mongo-contract-ts`; `@prisma/orm-family-sql` bundles `@internal/sql-contract-ts` and `@internal/sql-contract-psl`), and no exported function accepts `BuildRefusal`, `MongoContractRefusal`, `FieldBsonTypeRefusal` or `SharedTableRefusal`. So these defaults are reachable only through a bug of the release. They return a user error worded "for a reason this version does not name", which would be untrue: the version that produced the kind is the one wording it. The Mongo PSL interpreter and the Postgres PSL printer throw `InternalError` on the same kind of path, so the code does both.
- **Suggestion:** Throw `InternalError` in these five defaults, as the PSL interpreter does, keeping the sentinel assignment, and change their tests to expect it. Keep the worded default in `describeFullTextIndexProblem`, which is exported and so reachable by a user.

#### F13: A break record does not mention that a validator refusal's key may be undefined

- **Location:** `packages/9-public/@prisma/orm-family-mongo/api-breaks.json`, the two `BuildRefusal` records.
- **Issue:** The `validator` kind's `key` changed from `RefusalKey` to `RefusalKey | undefined`, so user code such as `if (r.kind === 'validator') r.key.kind` no longer compiles. The records' fingerprints cover the change, but their reasons, which the release notes are written from, mention only the `__proto__` refusal and the catch-all member.
- **Suggestion:** Add to both reasons that a validator refusal's `key` is `undefined` when the refusal is of a kind the builder cannot place.

### Deferred (out of scope)

- How the framework-domain sets are decided waits on agreeing whether this work may change `packages/1-framework`, as in rounds 1 and 2.

### Already addressed

| Finding | Fixed in | How |
| --- | --- | --- |
| F07 defaults hide a forgotten case | f54062a7bf | Each default assigns the kind to the sentinel's type, which fails to compile for an unhandled kind (compiled). `validatorRefusalKey` returns `undefined`, so `validatorRefusalError`'s worded default is reached and the two agree. |
| F08 defaults untested; shared-table consumers word any kind as an unscoped index | f54062a7bf | A test reaches each default; the shared-table consumers handle `unique` and `index` explicitly and word other kinds by variant, each with a test. |
| F09 `kind` as a union, intersections, `null` on aliases | f54062a7bf | All three read, with a `findValueSets` test; the sets found are decided. |
| F10 contract-view case passes with the bug | f54062a7bf | Replaced by `keyof View['entries']` equal to `'policy'`, which fails with the open form. |
| F11 `recommended` rules partly untested | f54062a7bf | Tests for a `recommended` value that is not a status and for `recommended` outside `pending`. |

### Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: every open set's type carries a catch-all member and the named values still autocomplete | **PASS** | Unchanged from round 2; `GeneratorCallRefusal` gains the sentinel, which carries only shared members. The language-service test still asserts completion. |
| AC2: a `never` check over an open set fails to compile, proven by a type test | **PASS** | Unchanged from round 2: four `never` lines (string, template, number, sentinel) are asserted to fail. |
| AC3: our own code that switches over an opened set has a sensible default branch, not a cast | **PASS** | Every default over an opened union of objects keeps the compile error and has a test (five test files run). No casts. Five defaults should throw instead of wording a kind (F12); that is a choice between two sensible defaults, not a missing one. |
| AC4: the check, run in CI, fails on an undeclared exported set | **PASS** | The check reads every shape round 2 named, with tests, and passes with 291 sets, all open or declared. Framework-domain sets are `pending`, which the check allows only there (deferred). |
| AC5: the check fails on an undeclared union written on a property | **PASS** | As in round 2. |
| AC6: the check fails on a stale or wrong `value-sets.json` entry | **PASS** | As in round 2, and both `recommended` branches are now tested. |
| AC7: each type change is recorded in its package's `api-breaks.json` and `api.txt` is refreshed | **PASS** | `api.txt` shows the new sentinels and the validator `key`; records exist for `GeneratorCallRefusal` and its carriers, and the Mongo fingerprints are updated. One reason is incomplete (F13). Not reproduced against a build here; CI's `api:check` and `api:compat` are the evidence. |

#### Summary

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 7 | AC1, AC2, AC3, AC4, AC5, AC6, AC7 |
| FAIL | 0 | |
| NOT VERIFIED | 0 | |
| WEAK | 0 | |

## Round 4

Reviewed at commit 701e0ab997 (and d045dda4e4, the pick of d9067c09d6). `node scripts/public-api/value-sets.mjs` passes with 288 sets; `node --test scripts/public-api/value-sets.test.mjs` passes (26 tests). Run under the shared lock, all passing: `refusal-errors.open-sets.test.ts` in the Mongo contract builder (8 tests), `refusal-diagnostics.open-sets.test.ts` in the Mongo PSL interpreter (5), `interpreter.sti-open-refusal.test.ts` in the SQL PSL interpreter (1), `merge-tables.open-refusal.test.ts` in the SQL contract builder (1), `open-sets.defaults.test.ts` in the Postgres target (5), `sql-renderer.open-sets.test.ts` in the MySQL adapter (4); `pnpm typecheck` in `packages/2-sql-family/9-family` passes, which compiles the new `unconverted-field.types.test-d.ts`.

### Summary

Both round-3 findings are fixed, and each fix for the outside review has a test that fails without it. One change to the check stops it seeing two sets that a later release could still break (system-design F22), and one makes a rare form invisible instead of misreading it.

### What looks solid

- `Object.hasOwn` guards. `INDEX_SHAPE_MESSAGES`, `ARTICLED_STATEMENT` and `POSTGRES_NODE_ENTITY_KIND` are plain object literals, so without the guard `__proto__` returns `Object.prototype` and `constructor` returns `Object`; each new test (`__proto__`, `constructor`, `toString`) would then get "[object Object]", a function's text, a thrown "not a function", or a value that is not `undefined`. The other lookups the branch keys by an opened set (`RELATIONAL_NODE_GRANULARITY`, `RELATIONAL_NODE_ENTITY_KIND`, `POSTGRES_NODE_GRANULARITY`) were already guarded by `Object.hasOwn`. I found no unguarded lookup the branch adds.
- `ConvertedColumn.by` is `'cast' | 'conversion'` again, the same as `8.0.0-rc.25` and as `ConvertedColumnJson`. The type test asserts the two are equal, which fails with `(string & {})`. Its six break records are rightly gone, and `api.txt` matches.
- Check fixes, each failing without its change: a template counts as a catch-all only with a `${string}` or `${number}` placeholder (the old pattern made `` (`C` & {}) `` open); a named declaration's `kind` is read, so a sentinel interface makes its union open and a `kind: string` member makes it not a set (the old code counted every named declaration as one closed value); `constValues` returns `undefined` for `readonly string[]` (it returned `null`, and the caller then threw on `null.every`); `seen` is copied per branch, so a member union shared by two branches is read in both (the old shared set dropped `Outer`).
- The `pending` rule reads the root `package.json` `version` and fails when it has no `-`. That is `8.0.0-rc.25` today, here and on `origin/main`, and `8.0.1` at the 8.0 cut, so it fails exactly from the release pull request on. The test checks both sides.
- The five defaults throw `InternalError`; their tests expect the throw by message.

### Findings

#### F14: A union with a finite template member is no longer seen at all

- **Location:** `scripts/public-api/value-sets.mjs`, `OPEN_LITERALS` and `shapeOfMembers`; the test "counts a template only with an unbounded placeholder as a catch-all".
- **Issue:** `'A' | 'B' | (`C` & {})` is a closed set of three values. It now matches neither `LITERAL` nor `OPEN_LITERALS`, so `shapeOfMembers` returns nothing and the union is not reported, and the test asserts that it is not found. An undeclared closed set of this form passes the check. No `api.txt` has such a member today.
- **Suggestion:** Count a template with no placeholder as one literal, and have the test expect `Finite` as a closed set.

Separately, the same named-declaration change drops a union whose member's `kind` is a type parameter, which removed `Activity` and `ActivityEndedResult`; that is system-design F22.

### Already addressed

| Finding | Fixed in | How |
| --- | --- | --- |
| F12 five defaults word a kind the release cannot produce | d045dda4e4 | Each throws `InternalError` and keeps the sentinel assignment; the five tests expect the throw. `describeFullTextIndexProblem` keeps its worded default, with a comment saying why. |
| F13 break record silent on the validator `key` | d045dda4e4 | Both `BuildRefusal` reasons say a validator refusal's `key` may now be `undefined`. |

### Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: every open set's type carries a catch-all member and the named values still autocomplete | **PASS** | Unchanged; `ConvertedColumn.by` is no longer open and is declared `closed`. |
| AC2: a `never` check over an open set fails to compile, proven by a type test | **PASS** | Unchanged from round 3. |
| AC3: our own code that switches over an opened set has a sensible default branch, not a cast | **PASS** | Defaults no user can reach throw `InternalError`; the one a user can reach words the kind; lookups keyed by an opened set use `Object.hasOwn`. Each has a test (six files run). |
| AC4: the check, run in CI, fails on an undeclared exported set | **WEAK** | It fails on every form it reads, with tests, and passes with 288 sets. It no longer sees `Activity` and `ActivityEndedResult`, where adding a kind without a hyphen breaks users (system-design F22), nor a union with a finite template member (F14, no instance). |
| AC5: the check fails on an undeclared union written on a property | **PASS** | As in round 3. |
| AC6: the check fails on a stale or wrong `value-sets.json` entry | **PASS** | As in round 3, and it now fails on a `pending` entry once the root version is not a prerelease, with a test. |
| AC7: each type change is recorded in its package's `api-breaks.json` and `api.txt` is refreshed | **PASS** | The `ConvertedColumn` records are removed with the change that made them unneeded, and `api.txt` shows the closed form; the `BuildRefusal` reasons are complete. Not reproduced against a build here; CI's `api:check` and `api:compat` are the evidence. |

#### Summary

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 6 | AC1, AC2, AC3, AC5, AC6, AC7 |
| FAIL | 0 | |
| NOT VERIFIED | 0 | |
| WEAK | 1 | AC4 |

## Round 5

Reviewed at commit f95ceef2d4 (changes since 701e0ab997: cafb9f4e16 and f95ceef2d4). Run under the shared lock: `node --test scripts/public-api/value-sets.test.mjs` passes (27 tests); `pnpm api:sets` passes with 290 sets. Each check change was tested by removing it from a copy of the script and running the tests against the copy. The sets found over every committed `api.txt` were compared between the script at 701e0ab997 and at the tip.

### Summary

F14 and system-design F22 are fixed: the check now finds `Activity` and `ActivityEndedResult` again, and a union with a finite template member. These are the only sets whose result changed, and both are listed `pending` with `open` recommended. The wording of the `pending` rule now names release 8.0 as `8.0.1` in the guide and in ADR 341, which matches `docs/oss/releasing.md`. The plan row no longer gives a count that can go stale (there are 144 `pending` entries). Three small points remain.

### What looks solid

- The type-parameter fix reads `interface ClientActivity<K extends ClientActivityKind = ClientActivityKind> extends ActivityBase` from the real framework `api.txt`, swaps `K` for its constraint, and reads `` ClientActivityKind = `${string}-${string}` `` as one value. Removing the swap, or removing the template-with-text test from `shapeOfMembers`, fails the new test and the committed-lists test.
- A type parameter with no constraint, or with constraint `string`, still makes its union not a set. That is right for `kind: string`, which stops narrowing on `kind` altogether.
- Removing `FINITE_TEMPLATE` from `shapeOfMembers` fails the `Finite` test.
- A template with a placeholder in parentheses with `& {}` is still read as a catch-all and not as a value, because `isTemplateWithText` needs the text to start and end with a backtick.

### Findings

#### F15: A `kind` written directly as a template on a named declaration is untested

- **Location:** `scripts/public-api/value-sets.mjs` line 171 (`FINITE_TEMPLATE.test(kind) || isTemplateWithText(kind)` in `shapeOf`).
- **Issue:** When this part is removed, all 27 tests still pass, and `api:sets` still finds the same sets. The only instance today reaches the template through a type parameter whose constraint is a named alias, so it uses the `shapeOfMembers` path instead. A declaration such as `kind: `x-${string}``, or `K extends `x-${string}``, goes through this untested branch.
- **Suggestion:** Add a declaration whose `kind` is written as a template with fixed text, and one written as a finite template, to the new test.

#### F16: ADR 341 and the script's header comment do not list the new shapes

- **Location:** ADR 341, "How it is checked" and the last point of "Consequences"; `scripts/public-api/value-sets.mjs` lines 7–11.
- **Issue:** The ADR lists the shapes the check reads, and says "The shapes it reads are listed above". The list does not mention a `kind` written as a template with fixed text, a `kind` written as a type parameter (read by its constraint), or a template member counted as a value. The script's header still says "a literal `kind`".
- **Suggestion:** Add those shapes to the ADR's sentence and to the header comment.

#### F17: ADR 341 calls `CodecTrait` closed, but it is `pending`

- **Location:** ADR 341, "What decides a set's kind"; the `CodecTrait` entry in `packages/9-public/value-sets.json`.
- **Issue:** The ADR says `CodecTrait` "is closed". The declarations file lists it `pending`, with `closed` recommended, because it is in the framework domain. Its reason also gives a caveat the ADR leaves out: extensions cast their namespaced traits into a `CodecTrait` array, so the array already holds values outside the type at run time. The other sets the ADR names (`AggregateFn`, `BinaryOp`, `WindowFn`, `JsonPathStep`, `Direction`, the referential actions, `JsonType`, `SqlBuiltinKind`) match their entries.
- **Suggestion:** Say that `CodecTrait` is recommended closed and waits with the other framework-domain sets, and give the caveat. Or leave it out of the ADR until the framework-domain slice decides it.

### Already addressed

| Finding | Fixed in | How |
| --- | --- | --- |
| F14 union with a finite template member not seen | f95ceef2d4 | A template with no placeholder counts as one value; the test expects `Finite` as a closed set and fails without the change. |
| System-design F22 `Activity` and `ActivityEndedResult` not seen | f95ceef2d4 | A `kind` written as a type parameter is read by its constraint, and a template with fixed text counts as one value. Both sets are listed `pending` with `open` recommended. Tested, and the test fails without either part. |
| System-design F23 "8.0.0" in the `pending` wording | cafb9f4e16 | The guide and ADR 341 say release 8.0, published as `8.0.1`. |
| System-design F24 stale count in the plan | cafb9f4e16 | The plan row no longer gives a count. |

### Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: every open set's type carries a catch-all member and the named values still autocomplete | **PASS** | No type changed in this round. The completion test passes. |
| AC2: a `never` check over an open set fails to compile, proven by a type test | **PASS** | Unchanged; the compiled test passes. |
| AC3: our own code that switches over an opened set has a sensible default branch, not a cast | **PASS** | No source changed in this round. |
| AC4: the check, run in CI, fails on an undeclared exported set | **PASS** | It now reads a `kind` written as a type parameter or a template, and a finite template member, each tested (one branch untested, F15). It passes with 290 sets, all open or declared. Compared with 701e0ab997, only `Activity` and `ActivityEndedResult` changed, from not found to found and declared. |
| AC5: the check fails on an undeclared union written on a property | **PASS** | Unchanged. |
| AC6: the check fails on a stale or wrong `value-sets.json` entry | **PASS** | Unchanged; the `pending` rule's wording now matches the release version `8.0.1`. |
| AC7: each type change is recorded in its package's `api-breaks.json` and `api.txt` is refreshed | **PASS** | This round changes no exported type, so no record or `api.txt` change is needed. |

#### Summary

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 7 | AC1, AC2, AC3, AC4, AC5, AC6, AC7 |
| FAIL | 0 | |
| NOT VERIFIED | 0 | |
| WEAK | 0 | |
