# System-design review: sets of values in the framework domain

Branch `ga-compat-framework-sets` against `bot/ga-compat-open-sets` (commits bd64673eb4, 9c23056b45, 9b20b0588a, 69bb52468e and two merges, tip 7d1ee7f336). Requirement 1 of `projects/ga-compat-additions/spec.md`.

Read for this review: spec requirement 1 and `plan.md`; ADR 341 in full; ADR 214 (parts B and C, and its consequences); `docs/Public API Compatibility.md` "Sets of values"; the earlier reviews in `reviews/open-sets/`; every changed entry of `packages/9-public/value-sets.json` (compared entry by entry with the base); every changed source file; the `api.txt` listings of `@prisma/orm-framework` and `@prisma/orm-toolchain`; `@prisma/cli-engine@0.10.4`'s protocol types in `node_modules`. Each finding below was checked in the code.

## What the slice does

The base listed the framework domain's sets as `pending` with a recommended kind. This slice decides each one: about 65 framework sets gain a catch-all member, about 30 become `closed` and about 50 become `input` or `type-parameter`. The `pending` status, its prerelease rule and its text in ADR 341 and the compatibility doc are removed. ADR 341 gains three reasons for closing a set (complete by construction, read from a stored format, mirrors the command-line tool's protocol) and a consequence: `===` does not remove the catch-all, so passing an open value to a narrower parameter needs a lookup.

## What holds

- The protocol closures are true. `@prisma/cli-engine` 0.10.4 types `Diagnostic.severity` as `"error" | "warn" | "info"` and `NextAction` as a closed shape, so `CliErrorEnvelope.severity`, `CliStructuredError.severity`, `Diagnostic.severity`, `StructuredError.severity` and `NextAction.kind` cannot carry a value the protocol does not list.
- The stored-format closures are true. `ChangeStrategy`, `DataLossLevel` and `AccessWideningLevel` derive from constants that `database-policies.ts` validates stored refs and markers against with `type.enumerated(...)`.
- `CodecTrait` closed agrees with ADR 214, which records both the closed union and the one cast per extension that puts namespaced traits into the array. The entry's reason says so.
- The split used for the runtime is the right shape: the type users pass in stays plain and the type middleware receive is open (`RuntimeMode` and `ActivityContext.mode`, `RuntimeExecuteOptions.scope` and `ActivityContext.scope`, `ClientActivityEnd.outcome` and `ClientActivityEnded.outcome`).
- The object defaults follow ADR 341: each assigns the kind to the sentinel's type and throws `InternalError`, so a kind added without a case still fails to compile for us.
- ADR 341, its index row and the compatibility doc no longer mention `pending`, and the check no longer accepts it.

## Findings

F01 (high). Sets users only receive are declared `input`. The direction rule makes each of these open or closed.

- `MigrationPlanArgument` appears in the public API only as `MigrationPlanArguments.from`, inside `DbUpdateSuccess.migrationPlan`, a result. Its `ambiguous` and `none` kinds carry reasons we compute. The entry's reason ("what a caller says a plan starts from") describes no exported parameter.
- `ContractEntryInput` and `ContractSourceFormat` are passed by the framework to methods a target implements: `InitContribution.contractEntry(input)`, `contractSample(mode)`, `starterContract(mode)`, `quickReference({ mode })`. The target receives them. The Postgres target already treats every kind other than `prisma7-schema` as `starter`, and every mode other than `typescript` as PSL (`packages/3-targets/postgres/9-facade/src/init/contract-entry.ts`), so a new value would produce a wrong entry without a compile error.
- `DbInitSuccess.mode` and `DbUpdateSuccess.mode` are results. "A caller receives only a mode it passed" is true at run time, not for the type: neither result is generic over the option, so a `never` check over `result.mode` breaks when a mode is added. Either make the result generic over the option's mode, or declare the result closed.

F02 (medium). Sets that exported functions return to families and targets are declared `input`, with reasons that describe today's callers ("a family only passes them on") rather than the type.

- `ControlPolicy` is returned by `effectiveControlPolicy()` and `governingControlPolicy()` and stored in `Contract.defaultControlPolicy`. By the slice's own reason for `ColumnDefault` and `ContractFieldType` (part of the stored contract), it is closed.
- `ScaffoldRuntime` is returned by `detectScaffoldRuntime()`, which the Mongo and MySQL targets call.
- `WrittenForm` is returned by `admittedForms()`, which the SQL family calls.
- `PslAttributeArgument`, `PslAttributeTarget`, `PslDefaultValue` and `PslDefaultFunctionValue.name` are parts of the document `ControlClient.inferPslContract()` returns, and `flatPslModels()` hands out. ADR 341 already closes syntax-tree unions; that is the reason that fits.

F03 (medium). ADR 341 has no rule for a set that flows both ways, and the slice decides such sets inconsistently. Several opened sets are written by families, targets or users and only read by us, as well as received by users: `ContractSourceDiagnostic.severity` (every family's contract source writes `'warning'`), `SchemaLabelPartRole` (families write roles in `schema-to-view.ts`), `FailedConversion.reason` (the SQLite runner writes `'invalidResult'`), `RuntimeErrorEnvelope.category` (the Postgres driver writes `'DRIVER'`), and `PlanQuestionVerb` (`PlanAnswer.verb` is what a user writes). Opening them removes the writer's spelling check, the cost ADR 341 gives for keeping inputs plain: a family that writes `role: 'keywrod'` compiles, and `partSpan()` drops the tone without a word. The runtime split in "What holds" is the pattern that keeps both checks. ADR 341 should say how a two-way set is decided (split it into a plain type for the writer and an open type for the reader, or state that the writer's check is given up), and the entries should follow it. This is the class the earlier review's F03 found for `JsonType` and `TemporalTag`.

F04 (medium). Four reasons state something the code contradicts. `StructuredErrorOptions.severity` says `StructuredError.severity` is open; it is closed, as a protocol mirror. `DbInitOptions.mode` and `DbUpdateOptions.mode` say the result's mode is open; both results are plain unions declared `input`. `Direction`'s reason, "the four directions on a grid", describes the command-line tool's unpublished migration-graph `Direction`; the published one is the PSL parser's `'next' | 'prev'`, which users pass to `nonTriviaSibling()` and `skipTriviaToken()`, so it is an input.

F05 (medium). `StatementActivity.returns` is opened, but `StatementEnded`'s members told apart by `returns` (`{ returns: 'rows' } | { returns: 'stats' }`) stay closed and undeclared, because the check reads only `kind` discriminants. Middleware receive both for the same statement. A new value in `StatementActivity.returns` needs a new `StatementEnded` member, which breaks a middleware's `never` check over `ended.returns`. The two are one set and need one decision: either close `StatementActivity.returns`, or give `StatementEnded` a member for the open case.

F06 (low). Widening a framework union pushed the same narrowing into each consumer. `blockOfAliasBase()` is copied word for word into the SQL family's `psl-named-type-resolution.ts` and the Mongo family's `type-aliases.ts`, because `TypeAliasBase` gained a sentinel; the language server defines `DeclaredPslSymbol` to strip `PslSymbol`'s. The framework owns `TypeAliasBase` and could export the narrowing once.

F07 (low). Functions are exported from their modules only so tests can reach default branches the release cannot reach: `mapPlannerError`, `mapMarkerCheckFailures`, `partSpan`, `refusalReason` (commit 69bb52468e says so) and both `blockOfAliasBase` copies. None reached a published entrypoint: no `api.txt` under `packages/9-public` names any of them. The rules index summarises `test-import-patterns.mdc` as "don't export for tests". For a union of objects the sentinel assignment already makes a forgotten kind a compile error, so a run-time test of the throw adds little; for those, the export and test can go. `planOrigin`, `spacePathOfRecordedPath` and `answerVerbOf` are extractions their callers use, which is fine.

F08 (low). `plan.md` still says slice 1b "waits for agreement to change that domain; the framework sets are listed `pending`", and its slice section still asks that no `pending` entry remain. This branch completes that work, so its plan row should say so in the same pull request.

F09 (low). "Complete by construction" is applied unevenly. `CheckExpectation.expects` (`absent`, `present`), `FailedCheck.phase` (`precheck`, `postcheck`) and `ResolvedAttributeArg.kind` (`positional`, `named`) are opened, while `OperationKind` (`read`, `write`), `ValueTypeSide` and `ExpectationFailureReason` are closed for that reason. Neither choice is wrong for any one set, but ADR 341 gives no test that tells them apart, so the next author cannot predict the decision.

## Out of scope for this pass

Whether each default branch's wording is right, and whether the new tests fail without their code, belong to the code review.

## Round 2

Scope: `git diff 7d1ee7f336 884d7eb402` read as new code, and ADR 341 and `plan.md` as changed in 72bc5cee3d (compared with both parents). Read again for this round: ADR 341 in full, `docs/Public API Compatibility.md` "Sets of values", every changed entry of `value-sets.json`, and the code each changed reason describes. Each finding was checked in the code.

### Round-1 findings

| Finding | State |
| --- | --- |
| F01 sets users receive declared `input` | Fixed. `MigrationPlanArgument` is open with a sentinel member; `ContractSourceFormat`, `ContractEntryInput`, `DbInitSuccess.mode` and `DbUpdateSuccess.mode` are closed. Two of the new reasons are wrong (F11). |
| F02 sets returned to families and targets declared `input` | Fixed. `ControlPolicy` (stored contract), `WrittenForm`, `WrittenValue` and the four PSL document sets are closed; `ScaffoldRuntime` is open. |
| F03 no rule for sets that flow both ways | Fixed in ADR 341: such a set is open when the application may switch over it, and the writer's spelling check is the accepted cost. The rule covers sets written by a target or an extension; F10 is a set it does not cover. |
| F04 reasons the code contradicts | Fixed for `StructuredErrorOptions.severity`, both `mode` options and `Direction` (now `input`, for `nonTriviaSibling()` and `skipTriviaToken()`). |
| F05 `StatementActivity.returns` and `StatementEnded` | Fixed: both closed; the type test asserts `'rows' \| 'stats'`. |
| F06 `blockOfAliasBase` copied | Fixed: one copy in `@internal/psl-parser`, next to `TypeAliasBase`. |
| F07 functions exported only for tests | Fixed: `mapPlannerError`, `mapMarkerCheckFailures`, `partSpan` and `refusalReason` live in their own modules, which their callers import. |
| F08 plan row | Fixed: the row says built, in review, with counts. The counts are right: of the 144 sets the base listed `pending`, 65 are now open, 39 closed, 38 input and 2 type parameters. |
| F09 "complete by construction" | Answered: ADR 341 now gives the test ("no value can be added without changing what the set describes"). The entries are unchanged and each is defensible under it. |

### Changed decisions, judged by the rules

- `ContractSourceFormat` and `ContractEntryInput` closed: right by the direction rule. The framework passes both to methods a target implements, and a new value is our own change, made in a major, like a new operator every renderer handles. Init also validates a target package's `authoringModes` against exactly `'psl'|'typescript'` (`init-target-package.ts` line 52), so the set is already closed at run time. The reasons are wrong (F11).
- `StatementActivity.returns` closed: right. Only `query()` and `execute()` send a statement, `run-with-middleware.ts` writes only those two values, and closing it keeps `StatementEnded`'s two members consistent with it.
- `ControlPolicy`, `WrittenForm`, `WrittenValue`, the PSL document sets, `DbInitSuccess.mode`, `DbUpdateSuccess.mode`: right. Each reason states its ground and its cost.
- `MigrationPlanArgument` open: right; it reaches users only in results. `printedPlanCommand` takes a subset of it, but that function is not published.
- `ScaffoldRuntime` open and `PlanQuestionVerb` and `ConfigSection` input: see F10 and F12.

### Findings

F10 (medium). `PlanQuestionVerb` is declared `input`, but users receive it. `PlanQuestion.verbs` hands the verbs to the application's prompt, which may switch over them to label its choices. The statement vocabulary already has `backfill` (`cli/src/orm/statement-verbs.ts` line 21), which no plan question asks with yet, so a new verb within 8.x is plausible, and it would break such a switch. By the direction rule the set is open or closed. `ScaffoldRuntime` has the same shape (`detectScaffoldRuntime()` returns it, users pass it to `shebangLineFor()`) and was opened, so two sets of one shape got opposite decisions. ADR 341's new rule covers sets "written by a target or an extension", not ones the application itself writes and receives. Suggestion: declare `PlanQuestionVerb` closed with a reason (a new verb is a new kind of answer every prompt must offer, made in a major), or open it and accept the lost spelling check as for other two-way sets. Then extend the ADR bullet to sets the application writes and receives, so the two cases are decided the same way.

F11 (medium). Two new reasons state what the code contradicts. `ContractSourceFormat`: "A new language needs every target to write a starter in it". In fact each target lists the languages it offers in `InitContribution.authoringModes`, and init offers only those (`cli/src/orm/init-inputs.ts` lines 792–802). `ContractEntryInput`: "Every target writes each kind". In fact `contractEntry` is optional, only the Postgres target implements it (Mongo, MySQL and SQLite do not), and `prisma7-schema` is passed only when the target's config module exports `prisma7Schema` (`init-contribution.ts`, the doc comment on `contractEntry`). The closures hold for other reasons. Suggestion: give those reasons. For both sets, a target's method receives the value, and a new value is our own change, made only in a major. For `ContractSourceFormat`, init also checks `authoringModes` against the two named languages.

F12 (low). `ConfigSection`'s reason says "a diagnostic hands one back only after it was asked for". `loadConfig` tags every diagnostic with its section, whatever was asked, in the untyped `meta.section` (`config-loader/src/load.ts` lines 115–118). `input` is still right, because no exported property hands the set out typed. Users get a typed value only by narrowing with `isConfigSection()`. Suggestion: say that.

F13 (low). `docs/Public API Compatibility.md` "Sets of values" does not mention the rule for two-way sets or the three grounds for closing a set that ADR 341 gained. Neither that doc nor ADR 341's "How it is checked" says that the check now fails on an entry with a key other than `package`, `type`, `status` and `reason`. Suggestion: add the two-way rule to the doc's paragraph on direction, and the unknown-key failure to both lists of what the check fails on.

## Round 3

Scope: `git diff 72bc5cee3d 124a9faeae` (the fixes in 774b6e294e and ADR 341's unknown-key sentence). Read for this round: ADR 341 in full, `docs/Public API Compatibility.md` "Sets of values", every changed entry of `value-sets.json`, `plan-questions.ts` around the answer path, `publish-surface/src/shells.ts`, `tsdown/shell-build.ts` and the built shells' `dist`. Each finding was checked in the code.

### Round-2 findings

| Finding | State |
| --- | --- |
| F10 `PlanQuestionVerb` declared `input` though users receive it | Fixed in the code: the set is open with `(string & {})`, its `input` entry is gone, and the type test asserts the open union. The ADR half is not fixed: ADR 341's two-way bullet still says "written by a target or an extension", while the doc now says "a target, an extension or the application" (F14). |
| F11 wrong reasons for `ContractSourceFormat` and `ContractEntryInput` | Fixed. Both reasons now say a target's init contribution receives the value and a new value is our own change, made in a major. The facts check out: `starterContract` and `contractSample` take a `ContractSourceFormat`, `init-target-package.ts` line 52 checks `authoringModes` against `'psl'\|'typescript'`, and `contractEntry` is optional. |
| F12 `ConfigSection` reason | Fixed: it says no exported property hands the set out typed, and names `meta.section` and `isConfigSection()`. |
| F13 doc and ADR silent on two-way sets, closing grounds and unknown keys | Fixed: the doc gains the two-way paragraph, the four grounds for closing, and a list of what the check fails on, unknown keys included; ADR 341's "How it is checked" names unknown keys too. |

### The doc and ADR 341 compared

They agree on the four kinds, on direction deciding the kind, on the catch-all forms, and on what the check fails on. The doc's four closing grounds cover the ADR's list (fixed outside the release, our own change made in a major, complete by construction, stored format, protocol). They differ in one place, F14. The doc also leaves out the ADR's sentence that a set only our own packages write and read is decided by what users do with it; that omission does not mislead.

### Findings

F14 (low). ADR 341 and the doc now state the two-way rule differently. ADR 341: "written by a target or an extension and received by an application". The doc: "written by a target, an extension or the application and received by someone outside our packages". `PlanQuestionVerb`, which the application writes and receives, is decided by the doc's wording and not covered by the ADR's. Suggestion: give ADR 341's bullet the doc's wording, as round 2's F10 asked.

F15 (medium). The check does not see a set that users receive through a type that is listed but not exported. `value-sets.mjs` records a property only when its line has an export path (line 156), and checks an alias only when it has one (line 258). So `AnsweredWithoutAsking.verb: ConsentVerb` in `@prisma/orm-toolchain` is never checked: users receive it as the second argument of their `answerQuestions` callback and may switch over it, yet it is neither open nor in `value-sets.json`. The `api.txt` files list 27 `(not exported)` unions of string literals across 8 packages, `ConsentVerb` among them; any of them reached only through an unexported type's property is unchecked in the same way. This predates round 3, but it limits acceptance criterion 1 ("every framework set is declared"). Suggestion: check properties and aliases of `(not exported)` types that an exported line reaches, and declare what it finds; or say in ADR 341 that such sets are out of scope, and why.

The packaging defect from keeping `blockOfAliasBase` unpublished is a code finding: code review F09.

## Round 4

Scope: `git diff 774b6e294e 1a975e1dff`. Read for this round: ADR 341's direction bullets, `docs/Public API Compatibility.md` "Sets of values", `projects/ga-compat-additions/plan.md`, `projects/ga-compat-additions/unexported-sets.md`, `publish-surface/src/platform-entrypoints.ts` and `shells.ts`, and `tsdown/shell-build.ts`. Each finding was checked in the files.

### Round-3 findings

| Finding | State |
| --- | --- |
| F14 ADR 341 and the doc state the two-way rule differently | Fixed in a0c26c7148. ADR 341's bullet now reads "written by a target, an extension or the application and received by someone outside our packages", which is the doc's wording and covers `PlanQuestionVerb`. |
| F15 the check does not see sets on types that are not exported | Moved to a new slice 1c, with the sets listed in `unexported-sets.md`. The move is reasonable: the work is a separate inventory of 65 sets, and slice 1b's sets are done. The record of it has gaps (F16). |

### The new pieces

Publishing `./psl-parser/type-alias-base` from `@prisma/orm-framework` is the right fix: the SQL and Mongo family shells import `blockOfAliasBase` from it at run time, so it has to be public. It is new published surface. Round 2 asked for it to be named in the pull request's `## API changes` section; check that it is.

The new check sits in the right place. Which subpaths a shell publishes is defined in `publish-surface`, and `platformEntrypointOf` now answers that question for the build, instead of the build working it out again. One concept is missing from its answer: a package mapped with `published: false` (code review F12).

`MIGRATION.PLAN_ANSWER_INVALID` follows ADR 239 and the CLI's error rule: a failure the caller's code causes is a structured error with a dotted code, and `InternalError` stays for the unreachable default in `answerVerbOf`. The `MIGRATION` namespace fits, beside `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION`.

### Findings

F16 (low). The record of the deferral is incomplete in three ways.

1. The plan row says "65 sets in 9 packages". `unexported-sets.md` lists 65 sets in 8 packages.
2. Round 3's suggestion was to make `pnpm api:sets` read types that are not exported when an exported line reaches them. Neither the plan row nor `unexported-sets.md` says slice 1c changes the check. If slice 1c only declares the 65 sets, nothing fails when a later change adds a set of this kind, and nothing checks that the declarations stay true.
3. `unexported-sets.md` says the sets must be declared "as slice 1c of plan.md says". The plan has only the table row; the "Slices" section has no section for 1c.

This slice's acceptance criterion 1, "every framework set is declared", now excludes the 8 framework sets on types that are not exported (`ArgTypeContext`, `FractionForm`, `TemporalFromTextResult` and others). The plan's row for slice 1b should say so.

Suggestion: correct the count, add a "1c" section to the plan saying that `api:sets` will read those types and fail on an undeclared set among them, and add a sentence to slice 1b's row that the sets on types that are not exported are left to slice 1c.

## Round 5

Scope: `git diff 1a975e1dff 0b5161e19c`. Read for this round: `projects/ga-compat-additions/plan.md` and `unexported-sets.md`, `publish-surface/src/platform-entrypoints.ts` and `shells.ts`, `tsdown/shell-build.ts`, `docs/reference/error-reference.md`, and the Migration System doc's "Questions before an apply". Each finding was checked in the files.

### Round-4 finding

| Finding | State |
| --- | --- |
| F16 the record of the deferral is incomplete | Mostly fixed in bd8f1c23f0. The count now reads 8 packages, matching `unexported-sets.md`. The plan has a "1c" section, so the pointer in `unexported-sets.md` now lands, and it says the check itself is extended to read those types, so a later set of this kind fails the check. One point is left: slice 1b's row still does not say that its sets on types that are not exported are left to slice 1c. |

### The new pieces

`published` now lives where the rest of "which paths a shell publishes" lives, in `publish-surface`, and the build asks `platformEntrypointOf` instead of reading `shells.ts` itself. `crossShellImportOf` names one rule, "how one shell imports another shell's code", and both places the build rewrites a name use it. That is the right shape. The rule for declarations is slightly different from the rule for JavaScript, because a declaration can never name an unpublished path, even its own shell's; code review F16 covers that.

The error-reference entry and the corrected Migration System sentence describe the same four refusals as the code, and `MIGRATION.PLAN_ANSWER_INVALID` remains the caller's error with `InternalError` kept for the unreachable default.

### Findings

F17 (low). The 1c section limits the extended check to types "where their name in `api.txt` is stable (not a numbered duplicate such as `Foo_2`)". A set on a type whose name is a numbered duplicate is then read by neither the current check nor the planned one, and neither file says how many such sets there are or how they will be covered. That is the same kind of gap round 3's F15 was about, at a smaller size.

Suggestion: in the 1c section, say how many sets sit on numbered duplicates in the trial run, and either how they are covered (for example, by making those names stable) or why leaving them is acceptable. Also add the sentence to slice 1b's row.

## Round 6

Scope: `git diff 0b5161e19c 48e9ed415e -- . ':!**/api.txt'`. Read for this round: ADR 271 (the activity tree, including its rejected alternatives), `runtime-middleware.ts`, `schema-diff.ts`, `psl-parser/src/attribute-spec/types.ts` and the binder, the cache middleware, `value-sets.json`'s new entries, `upgrade-instructions/README.md` and the `record-upgrade-instructions` skill, and the plan's 1b and 1c sections. Each finding was checked in the files.

### Round-5 finding

| Finding | State |
| --- | --- |
| F17 sets on types with a numbered name | Mostly fixed in 4bfb3dc41a: the 1c section now says the trial run lists such types as a count and each is decided by reading its source. The count itself is still not written down. The slice 1b row now says the sets on types that are not exported moved to 1c. |

### The new decisions

- `MismatchExplanation` gets its own catch-all member instead of opening `NodeMismatchExplanation.cause`. This is the right shape. The union is what users receive, so the union is where a later cause arrives. `NodeMismatchExplanation` is what a node's `explainMismatch` returns, and its two causes are a property of that kind of explanation, so closing it is honest. The `value-sets.json` reason says this plainly.
- `ArgTypeKind` closed. Right: a kind exists only as a combinator the framework exports, and the binder and the language server dispatch on every kind. Adding one is a new combinator that every reader must handle, which is a major change whatever the type says.
- The cache's end-side rule reads the hyphen, the property ADR 271 makes a client kind's definition, instead of a list of the ORM's kinds. Right: a list would refuse kinds an application defines, and ADR 271 already rejects a field or prefix for this and accepts that no family may add a runtime kind with a hyphen.

### Findings

F20 (low). ADR 271 still says "`Activity` is `StatementActivity | TransactionActivity | ClientActivity` in every program, so … a check such as `activity.kind !== 'statement'` leaves both a transaction and a client activity". This branch added a fourth member, whose kind is `'%future added value'` and which has no `contentHash`, so that check now leaves three kinds, and code that then calls `contentHash()` no longer compiles. The ADR is the record a reader uses to learn the middleware model, and it now contradicts the type.

Suggestion: edit ADR 271's paragraph in place to name the fourth member, say what it is for (a kind a later 8.x release adds), and say that a middleware excludes it before reading a client activity's `contentHash`.

Routed elsewhere: the worker's lost reply (code review F17), the unused `prisma7PostgresBinding` record (code review F18), and the upgrade entry's audience and detection (code review F19).
