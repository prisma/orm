# Code review: framework and toolchain sets of values (prisma/orm#31257)

Reviewed: branch `ga-compat-framework-sets` at `6e1d06e56f`, diff `origin/main...HEAD` (188 files). Lens: principal engineer.

Read for expectations: `projects/ga-compat-additions/spec.md` (requirement 1, "Done when"), `plan.md` (slices 1 and 1b), ADR 341 in full, ADR 271's changed paragraph, `docs/Public API Compatibility.md` ("Sets of values", "Recording a break you mean"), AGENTS.md, and the rules named in the brief.

Ran: `node scripts/public-api/value-sets.mjs` (295 sets, all open or declared), `node --test scripts/public-api/value-sets.test.mjs` (28 pass), and under the shared lock the new test files `framework-components/test/open-sets.defaults.test.ts` (5 pass) and four CLI files (`utils/open-sets.defaults`, `control-api/plan-answer-verb`, `orm/db-schema-part-span`, `control-api/planner-error`; 15 pass). CI on the PR head was still running.

## Summary

The type changes do what ADR 341 asks. The framework's received sets carry `(string & {})` or a `'%future added value'` member. Closed sets now rest on the grounds the amended ADR lists. Most of our own switches got default branches that assign the value to the sentinel's type. The answer-callback errors now reach callers as `MIGRATION.PLAN_ANSWER_INVALID` instead of `InternalError`, which is right now that `PlanQuestionVerb` is open. The upgrade instructions name only exports that exist.

The weak part is the records. About 174 break records repeat another record for the same export and fingerprint, which this branch's own earlier commit set out to stop. About 1,000 new records give one generic reason that names no set, including about 100 whose export is itself the set that opened. Two `value-sets.json` reasons call `DbInitSuccess.mode` and `DbUpdateSuccess.mode` closed, but this PR opens them. Eleven default branches throw without the sentinel assignment, so a kind we add and forget to handle compiles. The ADR says that assignment is how we keep the compiler's check.

## What looks solid

- The catch-all shapes match the ADR: templates for prefixed codes (`` (`PSL_${string}` & {}) `` on `PslDiagnosticCode` and `RefusalDescription.code`), sentinel members that carry only what every kind has (`FromResolution`, `PlannerError`, `PslAttributeArgument`, `ControlProgressEvent`), and a second-property sentinel for migration statements' `entity`.
- Most object-union defaults use `const later: '%future added value' = x.kind`, as `docs/Public API Compatibility.md` prescribes. Examples are `migrationSubjectKey`, `describeRefusal`, `mapRefResolutionError`, `integrityViolationToCheckFailure`, `argumentWords` and the MySQL, SQLite and Postgres DDL defaults. The last two also drop a `blindCast` that is no longer needed.
- `checkAnswers` now throws `errorPlanAnswerInvalid` with `meta` and is tested for every refusal path (`db-update.test.ts`). The error reference and the Migration System doc both say so. `answerVerbOf` uses a `Map`, so `constructor` and `toString` cannot pass as verbs, and the test covers that.
- `partSpan` uses `Object.hasOwn` before indexing the tone table. Its test covers `constructor` and `toString`.
- `InitAuthoring` keeps `init`'s own choice of starter closed, while `ContractSourceFormat` opens. A typo in `--authoring` handling therefore still fails to compile.
- `db init` and `db update` take their document's `mode` from the flag the command was given, not from the now-open result field, and the upgrade text tells API users to do the same.
- The cache middleware tells a client result apart by the hyphen that `ClientActivityKind` (`` `${string}-${string}` ``) and ADR 271 guarantee. Its test fails without the guard, because the fixture's key `call-hash` is what the store would hold.
- `api:sets` drops `pending` and refuses unknown keys, as ADR 341 now says. The closed and input reasons I sampled cite their real ground: the cli-engine protocol version for severities, ADR 214 for `CodecTrait`, ADR 224 for `ControlPolicy`.
- Every type named in both upgrade-instruction entries exists in a published `api.txt`. The detection patterns name real hooks (`onQuery`, `onExecute`, `onActivity`, `onRow`, `beforeEncode`).
- No bare `as` in production code. The new `as unknown as` and `{} as X` are in test files only, which the cast rule exempts.

## Findings

### F01: about 174 break records repeat another record for the same export (Medium)

- **Location:** `packages/9-public/@prisma/*/api-breaks.json`. New duplicate pairs per package: family-sql 50, family-mongo 33, mysql 14, toolchain 11, target-sqlite 9, mariadb 8, target-postgres 8, sqlite 7, target-mysql 7, postgres 6, mongo 5, target-mongo 5, supabase 3, and 2 each in arktype-json, pgvector, postgis and postgres-contrib. `origin/main` has 6.
- **Issue:** each pair has the same `path`, `export`, `test` and `fingerprint` but a different `reason`. For example, in `orm-extension-pgvector`, `./control` `default` (`7f4d16fb986b8dce`) has one record for `MigrationOperationClass` and one for extension capabilities. Commit `ff2d53a709` on this branch set the rule "one record per export where main and this branch both changed it", and the tip commit says "break records combined". The release notes are written from these reasons, so a reader sees one break listed twice with half its cause each time.
- **Suggestion:** merge each pair into one record whose reason states both causes, as `ff2d53a709` did for Mongo. Add a check in `records.mjs` that refuses two records with the same path, export, test and fingerprint, so the next merge with main cannot bring them back.

### F02: about 1,000 records give a generic reason, including about 100 whose export is itself the opened set (Medium)

- **Location:** 1,003 new records across 19 packages with the reason "A set of values in the framework that this export uses now carries a catch-all member, …". For example, `orm-framework` `./contract` `ColumnDefault`, `./components` `CastRefusal` and `ActivityEndedResult`, and `orm-toolchain` `./cli/control-api` `EmitFailureCode` and `PlanQuestionVerb`.
- **Issue:** `docs/Public API Compatibility.md` asks for "a reason a user would accept", and the release notes must name the break. For 104 of these records the export is the set that gained the catch-all, so "a set this export uses" is wrong and hides the one fact a user needs. The other records do not say which set changed either. The branch can write specific reasons: `Activity` and `AccessWideningLevel` have them.
- **Suggestion:** where the export is the opened set, use the specific form ("A column default (`ColumnDefault`) now carries…"). For an export that only uses a set, name the set it reaches, such as "uses `MigrationOperationClass`, which now…". The generator already knows which opened set changed the export's fingerprint.

### F03: two `value-sets.json` reasons call sets closed that this PR opens (Medium)

- **Location:** `packages/9-public/value-sets.json`, entries `DbInitOptions.mode` and `DbUpdateOptions.mode` (lines 1055–1064).
- **Issue:** both reasons say "The mode the result repeats, DbInitSuccess.mode, is closed, so a new mode is made only in a major version." This PR changes `DbInitSuccess.mode` and `DbUpdateSuccess.mode` to `'plan' | 'apply' | (string & {})` (`cli/src/control-api/types.ts`), and the upgrade instruction tells users to stop reading the result's mode. The reasons were true at `884d7eb402` and are false now. No other reason in the file names a closed set that is not closed; I checked every "X is closed" phrase against the closed entries.
- **Suggestion:** use the plain input reason the `Execute*Options.mode` entries use, or say that the result's mode is open.

### F04: eleven default branches throw without the sentinel assignment, so a kind we forget compiles (Medium)

- **Location:**
  - `2-sql-family/1-core/schema-ir/src/ir/sql-column-default-ir.ts:138` and `:190`
  - `2-sql-family/2-authoring/contract-ts/src/column-defaults.ts:162`
  - `2-sql-family/2-authoring/contract-psl/src/psl-named-type-resolution.ts:126`
  - `2-mongo-family/2-authoring/contract-psl/src/type-aliases.ts:238`
  - `3-targets/postgres/1-target/src/core/psl-infer/infer-model-blocks.ts:379`
  - `3-targets/postgres/9-facade/src/init/contract-entry.ts:15`
  - `3-targets/sqlite/1-target/src/core/migrations/op-factory-call.ts:1834`
  - `2-sql-family/9-family/src/core/migrations/statement-planning.ts:1121` (`operationsOutsideStatementPlanner`)
  - `1-framework/1-core/framework-components/src/control/migration-statements.ts:463` (the default of `renameStatementJson`, through `futureStatement`, whose parameter is `{ kind: string; entity: string }`)
  - `1-framework/3-tooling/cli/src/control-api/statements/resolve-statements.ts:1514` (`typeText`: `default: return type.kind`)
- **Issue:** ADR 341 says "each default assigns the value to the sentinel's type, so a kind our own code forgets to handle is still a compile error for us", and the Public API guide says the same. These sites test `x.kind !== 'literal'` (or `'block'`, `'starter'`, `'function'`) and throw, or fall to a `default` that accepts any string. Suppose `ColumnDefault` gains `'sequence'` in 8.2. All of these compile, and the forgotten case surfaces as an `InternalError` at run time, or in `typeText` as the kind's raw name in a message. `operationsOutsideStatementPlanner` has a second problem. It switches on `entity` after removing only `kind: 'rename'`, so the member `{ kind: '%future added value'; entity: string }` matches `case 'field'` and is silently planned as accounting for no operations. That cannot happen in this release, but it is exactly the silent drop the sentinel is meant to stop. None of these defaults has a test (I searched the tests for each message).
- **Suggestion:** at each site, narrow and assign: `if (x.kind !== 'literal') { const later: '%future added value' = x.kind; throw new InternalError(…); }`. Type `futureStatement`'s parameter with the sentinel. In `operationsOutsideStatementPlanner`, exclude `kind === '%future added value'` before the `entity` switch. Make `typeText`'s default assign and throw like its siblings.

### F05: `shebangLineFor` turns any string a user passes into a shebang (Low)

- **Location:** `1-framework/3-tooling/migration/src/runtime-detection.ts:17`, published as `@prisma/orm-toolchain/migration-tools` `shebangLineFor(runtime: ScaffoldRuntime)`.
- **Issue:** opening `ScaffoldRuntime` makes `shebangLineFor('nodee')` compile, where it was a type error before. The new default returns `#!/usr/bin/env -S nodee`. A user can reach this path, and ADR 341 says such a path returns an ordinary error. No document asks for a guessed shebang, and the test (`'workerd'`) locks the guess in.
- **Suggestion:** throw an ordinary error that names the three runtimes this release writes shebangs for, and test that.

### F06: `api:sets` takes a sentinel on any property as the catch-all for a union of several kinds (Low)

- **Location:** `scripts/public-api/value-sets.mjs`, `hasSentinelProperty` and its use in `shapeOfMembers`.
- **Issue:** I ran `findValueSets` on `{ kind: 'rename'; entity: 'model' } | { kind: 'rename'; entity: '%future added value' } | { kind: 'convert'; entity: 'field' }` and it reported the set open, although `kind` has no catch-all and an exhaustive switch over `kind` still compiles. ADR 341 asks for the `kind` sentinel, plus a second-property sentinel where one exists. The test covers only a union with one kind, where the result is correct. No published set depends on the gap today: the three sets open only through a non-`kind` sentinel (`ResolvedRenameStatement`, `StatementEnded`, `MismatchExplanation`) each have a single `kind` or none.
- **Suggestion:** count a second-property sentinel as the catch-all only when every member has the same `kind`, or when the union has no `kind`. Add the three-member case above to the test.

### F07: the policy schema type tests no longer catch drift between the schema and the type (Low)

- **Location:** `framework-components/test/database-policies.types.test-d.ts:18`, `:22`.
- **Issue:** `toEqualTypeOf` became `toExtend`. That was needed, because the arktype schema infers the closed values while the type is open. But `toExtend` also passes when the schema gains a property the type lacks, which the old test caught.
- **Suggestion:** keep `toExtend` for the value positions, and add `expectTypeOf<keyof …>().toEqualTypeOf<keyof …>()` on both levels, so a property added to only one side fails.

### F08: a test teaches the comparison the upgrade guide says never matches (Low)

- **Location:** `framework-components/test/client-activity.test.ts:84`.
- **Issue:** the middleware under test excludes `activity.kind === '%future added value'` at run time before calling `contentHash()`. Both upgrade entries say that comparison "never matches" at run time and tell authors to check for the hyphen instead. The test would pass for a real later kind only by accident, and it is the example a reader copies.
- **Suggestion:** exclude non-client kinds with the hyphen check the cache middleware uses, or with `activity.kind.includes('-')`.

### F09: two defaults over values the same release cannot produce return text instead of throwing (Low)

- **Location:** `cli/src/utils/cli-errors.ts:1287` (`refNotFoundFix`: "Provide a valid ${grammar} reference."), and `3-targets/postgres/1-target/src/core/psl-print/column-defaults.ts:88` (`: columnDefault.kind`).
- **Issue:** `grammar` is produced by `migration-tools` in the same release, so ADR 341's rule is to throw `InternalError`. `mapRefResolutionError` does throw for an unknown `kind` two cases further down. The Postgres branch is dead, because `mapDefault` throws for an unknown kind first, but it would print the sentinel name into a refusal.
- **Suggestion:** throw in `refNotFoundFix`'s default, and update its test. In `buildColumnDefault`, replace the third branch with the assignment-and-throw from F04, or remove it.

### F10: build-tool changes the spec and plan do not ask for (Low, for the description)

- **Location:** `packages/0-config/tsdown/shell-build.ts` (`crossShellImportOf`), `packages/0-shared/publish-surface/src/platform-entrypoints.ts` (`published`), and `scripts/public-api/api-compat.mjs` / `compat-worker.mjs` (job over IPC).
- **Issue:** these fix real failures: a declaration that referenced another shell's unpublished path, and `spawn E2BIG` on a large job. Both are tested. But neither slice 1b nor ADR 341 mentions them, so a reviewer of "declare the framework's sets" will not expect build behaviour to change.
- **Suggestion:** no code change. Name both in the pull request description, with the failure each one fixes.

## Deferred

- Sets on types that are not exported: moved to slice 1c in `plan.md`, with the trial list in `unexported-sets.md`.
- Whether a toolchain of a later 8.x can hand a target facade of an earlier one a new `ContractEntryInput` kind, which would make `contract-entry.ts`'s `InternalError` reachable. That depends on the packages' version rules, which this PR does not change.

## Acceptance criteria

| Criterion | Source | Verdict | Evidence |
| --- | --- | --- | --- |
| Every exported set users may switch over is open, closed, input or type parameter | Spec 1 | PASS | `node scripts/public-api/value-sets.mjs`: 295 sets, no problems |
| An open set has a catch-all member (`(string & {})`, template, or `kind` sentinel) | Spec 1 | PASS | api.txt diffs; `migration-statements.types.test-d.ts` asserts the `kind` and `entity` sentinels exist (`not.toBeNever`); `config-types.test-d.ts`, `plan-answer-verb.types.test-d.ts` and `runtime-middleware.types.test-d.ts` assert the catch-all with `toEqualTypeOf` |
| Each closed set is listed with its reason in a file the check reads | Spec 1 | PASS | 16 framework and toolchain closed entries, each citing an ADR ground |
| Input sets stay plain and are listed as inputs | Spec 1 | WEAK | 41 entries; two reasons are false (F03) |
| Type-parameter sets are listed with that reason | Spec 1 | PASS | `AuthoringNamespaceKey`, `EntityDeclaration` |
| CI fails on an exported set that is none of these | Spec 1 | WEAK | `value-sets.test.mjs` plants an unmarked set and asserts the problem; a multi-kind union with only a second-property sentinel passes as open (F06) |
| Error codes are open | Spec 1 | PASS | `EmitFailureCode`, `RenderContractDtsFailureCode`, `PslDiagnosticCode`, `RefusalDescription.code`, `RuntimeErrorEnvelope` category |
| Sets an extension can add to are open | Spec 1 | PASS | `SchemaLabelPartRole`, `ArgTypeKind`, `PslSymbol`, `ScopeResolution`, `Activity` |
| Covered by a test that fails without it | Spec "Done when" | WEAK | String-set defaults are tested (`open-sets.defaults.test.ts` ×2, `db-schema-part-span`, `unconverted-field-advice`, `data-loss-question`, `runtime-detection`); 11 object defaults have neither a test nor the compile-time assignment (F04) |
| The framework domain's own sets are declared | Plan 1b | PASS | `@prisma/orm-framework` and `@prisma/orm-toolchain` sets all open or declared |
| Limited to declaring sets and default branches; no code moved into the framework to share it between families | Plan 1b | PASS | `f38fa1b60b` moved the type-alias-base helper back into each family; new framework files are extractions within the CLI for tests. Build-tool changes are outside the slice (F10) |
| Default branches where our code switches over now-open sets | Plan 1b / ADR 341 | WEAK | Most assign to the sentinel; 11 do not (F04); one user-reachable default guesses instead of erroring (F05) |
| Type changes recorded in each package's `api-breaks.json` | Plan 1 (applied in 1b) | WEAK | Records exist and the check accepts them (CI still running), but 174 duplicate pairs (F01) and generic reasons (F02) |
| No `pending` entry before 8.0 | Plan 1 | PASS | `STATUSES` is `closed`, `input`, `type-parameter`; test asserts `pending` is refused |
| Upgrade instructions for apps and extensions | Brief | PASS | `upgrade-instructions/pending/open-sets-of-values/{app,extension}/instructions.md`; every named type and hook is in a published `api.txt` |
| Plan records the slice | AGENTS.md doc maintenance | PASS | `plan.md` row 1b and the new 1c section |

## Round 2

Reviewed: `git diff b04832a5d6 06e846b454`, tip `06e846b454`. Lens: principal engineer. Finding numbers continue from the system design review's round 2 (R2-F01 to R2-F04 are there).

Ran: `node scripts/public-api/value-sets.mjs` (298 sets, no problems); `node --test scripts/public-api/value-sets.test.mjs scripts/public-api/records.test.mjs` (39 pass); `pnpm check:error-reference`; under the shared lock, `render-psl-attribute.open-sets.test.ts` (1 pass), `runtime-detection.test.ts` (8 pass), `client-activity.test.ts` and `open-sets.defaults.test.ts` in framework-components (31 pass). Every break file at the tip passes `readRecords`, has no two records for the same path, export and test, and has no record with the old generic reason. The session's own final `api:compat` logs (`wip/fx/final-*.log`, after the fixes were built) show 0 unrecorded breaks in every package. CI on the tip was still running.

To check the record reasons, I re-ran the tracing part of `wip/fx/rebuild-records.mjs` against the tip, without writing, for all 2,012 records whose reason names opened sets (helper in `wip/r2review/` of the review worktree). 1,909 reasons come from the type trace, 41 would come from the TypeScript message, and 62 are older reasons kept from main. I checked every set named in a "now carries" sentence against the tip's `api.txt` listings.

### R2-F05 (medium): 16 records say `CheckExpectation.expects` gained a catch-all member, but this pull request closed it

- **Location:** `packages/9-public/@prisma/orm-family-sql/api-breaks.json`, paths `./family` and `./family/control`, exports `CreateSqlMigrationPlanOptions`, `SqlMigrationPlan`, `SqlMigrationPlanOperation`, `SqlMigrationRunnerExecuteOptions`, `SqlPlannerSuccessResult`, `StorageTypePlanResult`, `createMigrationPlan`, `plannerSuccess`.
- **Issue:** their reasons say "What a migration check expects (CheckExpectation.expects) now carries a catch-all member". Commit `3a4b556e5e` closed it, so the release notes would name a change that is not in the release. The break these records cover is `MigrationOperationClass`: the compatibility log's message for each is "Type 'string & {}' is not assignable to type 'MigrationOperationClass'". The rebuild script keeps a branch reason that already names a set (`namedSet`) and adds no traced one, so the stale reason survived. This is the only stale set name: every other set named in a reason is open at the tip.
- **Suggestion:** replace "What a migration check expects (CheckExpectation.expects)" with "A migration operation's class (MigrationOperationClass)" in these 16 records, keeping the rest of each reason. Fingerprints do not change.

### R2-F06 (low): an alphabetical list cut at six names can hide the set the break is about

- **Location:** 99 records whose reason ends "and N other sets"; built by `setReason` in `wip/fx/rebuild-records.mjs`.
- **Issue:** the list is every opened set the export reaches, sorted by name, cut after six. For `SupabaseOptions` and `SqlExecutionOptions` the break message is about a column default's `function` member, but the six shown are `Activity` and five other activity sets, and `ColumnDefault` is among the "8 other sets". `TypeScriptRenderableMysqlMigration` and `TypeScriptRenderableSqliteMigration` break on `MigrationOperationClass`, which is hidden the same way. The names shown are true (the export does reach them through its declarations, as its fingerprint does), but a reader of the release notes sees the wrong cause. 27 records also say "1 other sets".
- **Suggestion:** put the set the message names first (the script already reads it for its fallback), then the rest. Or name all of them; the longest list is 27 names. Write "one other set" for one.

### R2-F07 (low): `api:sets` skips a union whose second kind appears only in a second-property sentinel member

- **Location:** `scripts/public-api/value-sets.mjs`, `shapeOfMembers` (`if (!secondProperty) values++`) and `findValueSets` (`values < 2 && !open`).
- **Issue:** a member with a second-property sentinel adds its kind to `kinds` but not to `values`. I ran `findValueSets` on `{ kind: 'a'; entity: 'x' } | { kind: 'b'; entity: '%future added value' }`: it is reported as no set at all, so it needs no declaration, although it is closed on `kind` and `switch (s.kind) { case 'a': case 'b': … default: const n: never = s }` compiles. No published type has this shape today.
- **Suggestion:** when the set is not open, test the number of distinct kinds (`kinds.size + unnamedKinds`) against 2, not `values`. Add the union above to the new test.

### R2-F08 (low): the file comment still says a sentinel on any property opens the set

- **Location:** `scripts/public-api/value-sets.mjs`, lines 11 and 12 of the header.
- **Issue:** "a member whose `kind` or other property is the sentinel `'%future added value'` makes the set open" is the rule round 1 found wrong. The new comment above `shapeOfMembers` and ADR 341 state the new rule; the header contradicts both.
- **Suggestion:** "a member whose `kind` is the sentinel makes the set open, and so does one whose other property is, when every member has the same `kind`".

### R2-F09 (low): a new statement kind with an existing entity still compiles in `operationsOutsideStatementPlanner`

- **Location:** `packages/2-sql-family/9-family/src/core/migrations/statement-planning.ts`, `operationsOutsideStatementPlanner`.
- **Issue:** after `rename` and the `kind` sentinel are removed, the function switches on `entity` for both `backfill` and `convert`. A kind added later with entity `field`, say `split`, lands in `case 'field'` and is planned as accounting for no operations, with no compile error. ADR 341 promises that a kind our own code forgets is a compile error. The `entity` default is now right.
- **Suggestion:** switch on `kind` first (`backfill`, `convert`, default assigning to the sentinel), then on `entity` inside each.

### R2-F10 (low): the app upgrade instruction names `ContractSourceFormat`, which no type an app receives uses

- **Location:** `upgrade-instructions/pending/open-sets-of-values/app/instructions.md`.
- **Issue:** in the published listings, `ContractSourceFormat` appears only in `./cli/init-contribution` (`InitContribution`, `QuickReferenceInput`, `ContractEntryInput`), which target and extension authors implement. An app reads `config.contract.source.format`, which stays `'psl' | 'typescript'`. The extension instruction is right to list it; the app instruction tells app authors to add a default branch that their code cannot need.
- **Suggestion:** remove "a contract source format (`ContractSourceFormat`)" from the app instruction and from its detection pattern, which also lists it.

### The message fallback in the rebuild script

Where the trace found no opened set, the script read the set's name from the TypeScript message with six patterns. All 41 such records name the right set: 28 `MigrationOperationClass` (the message names it), 12 `ColumnDefault` (the message's `{ kind: 'literal'; value; inStoredForm? }` member is `AuthoredColumnDefault`, which is `ColumnDefault` plus that member, so the sentinel comes from `ColumnDefault`), and 1 `MigrationSubject`. Ten of the 28 were not used, because an older reason took precedence; those are R2-F05.

### Round-1 findings

| Finding | Status | Agree | Note |
| --- | --- | --- | --- |
| F01 duplicate records | Fixed | Yes | One record per export, and `records.mjs` now refuses a second record of the same break, with a test. |
| F02 generic reasons | Fixed | Mostly | None left. 16 reasons name a closed set (R2-F05); truncated lists can hide the cause (R2-F06). |
| F03 `mode` reasons | Fixed | Yes | |
| F04 defaults without the sentinel assignment | Fixed | Yes | All 11 sites assign to the sentinel's type or narrow by equality first; `typeText` now throws. One residual in `operationsOutsideStatementPlanner` (R2-F09). |
| F05 `shebangLineFor` guesses | Fixed | Yes | Throws `MIGRATION.SCAFFOLD_RUNTIME_UNKNOWN`, documented, tested by code and `meta`. |
| F06 second-property sentinel | Fixed | Yes | New test covers the three-member case. Residual: R2-F07. |
| F07 policy schema drift | Fixed | Yes | `keyof` equality at both levels, which are the only two. |
| F08 test teaches the sentinel comparison | Fixed | Yes | Uses the hyphen, as the cache middleware does. |
| F09 two defaults return text | Fixed | Yes | `refNotFoundFix` throws `InternalError` and its test expects it; `writtenDefault` assigns and throws. |
| F10 build-tool changes not in the description | Not fixed | Yes | See system design R2-F03: the description now also names a helper and an export that do not exist. |

The merge commit `b04832a5d6` had taken main's `orm-toolchain/api.txt`, dropping this branch's opened sets from the listing; `06e846b454` restores them, and `api:sets` passes at the tip.
