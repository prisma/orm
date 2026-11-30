# System design review: framework sets (prisma/orm#31257, commit 6e1d06e56f)

Reviewer lens: architect. Scope: `git diff origin/main...HEAD` on `ga-compat-framework-sets`.

## What I read

- `projects/ga-compat-additions/spec.md` (requirement 1), `plan.md` (slices 1, 1b, 1c), `unexported-sets.md`.
- ADR 341 in full, and its diff in this pull request. ADR 271 (its diff), ADR 214 (the `CodecTrait` passages), ADR 224 (the vocabulary and alternatives), and the ADRs that mention the changed types (191, 254, 324).
- The compatibility policy, sections 1, 5.1 and 6.1.
- `AGENTS.md`, `.agents/rules/never-change-the-framework-domain.mdc`.
- `packages/9-public/value-sets.json` (every framework and toolchain entry), `scripts/public-api/value-sets.mjs`, `docs/Public API Compatibility.md`, the two upgrade instruction files, and the source of each changed framework type and its default branches.
- `@prisma/cli-engine` 0.10.4's `protocol` declarations, to check the closed reasons that cite it.

I ran two one-file `tsc` probes (through the shared lock) and one call of `findValueSets` to confirm F03, F08 and the `Record` behaviour in F10.

## Summary

The change fits the system. It changes only the framework's own exported types and gives the framework's own code default branches; it adds no new framework concept and moves no family code into the framework (the earlier shared type-alias-base helper was removed again in f38fa1b60b, so each family handles an unknown base itself, as plan slice 1b asks). ADR 271 was updated in place. `CodecTrait` and `ControlPolicy` end closed, as ADR 214 and ADR 224 need.

The findings are about the declaration file telling the truth, two places where an open name hides a closed set users actually switch over, a gap in the check, and ADR 341 text that no longer matches the code or the decisions.

## Findings

### F01 (medium): two `input` reasons say a result's mode is closed, but this pull request opens it

Location: `packages/9-public/value-sets.json`, entries `@prisma/orm-toolchain` `DbInitOptions.mode` and `DbUpdateOptions.mode`.

Issue: both reasons say "The mode the result repeats, DbInitSuccess.mode [DbUpdateSuccess.mode], is closed, so a new mode is made only in a major version." The `api.txt` listing has `DbInitSuccess, readonly required property mode: 'apply' | 'plan' | (string & {})` (line 493) and the same for `DbUpdateSuccess` (line 535). Commit 805b47bd00 opened them; the reasons were not updated. The app upgrade instruction says the opposite of the reasons: "For the `mode` of a `dbInit()` or `dbUpdate()` result, use the `mode` the call was given." A reader of the declaration file is told something false.

Suggestion: rewrite both reasons to match the code, such as "An option users pass to us; our code reads it. The result repeats it as `DbInitSuccess.mode`, which is open." Also consider whether the result's mode needs to be open at all: it only ever repeats the caller's own option, so typing it by the option the caller passed (a type parameter) would let callers keep an exhaustive check without risk. Either is defensible; the false reason is not.

### F02 (medium): `ContractSourceFormat` and `ArgTypeKind` are opened, but the values users switch over are typed by closed unions

Location: `packages/1-framework/1-core/config/src/contract-source-types.ts` (`ContractSourceFormat`, `ContractSourceProvider`); `packages/1-framework/2-authoring/psl-parser/src/attribute-spec/types.ts` (`ArgTypeKind`, `ArgType`, `ArgTypeVariant`); both upgrade instruction files.

Issue:

- `ContractSourceFormat` is now `'psl' | 'typescript' | (string & {})`. But a user reads a source's format from `config.contract.source.format`, which is typed by `ContractSourceProvider = PslContractSourceProvider | TypeScriptContractSourceProvider`, so it is `'psl' | 'typescript'`. The pull request's own test asserts this (`config-types.test-d.ts`: `expectTypeOf(result.contract!.source.format).toEqualTypeOf<'psl' | 'typescript'>()`). A tool that switches over `source.format` with a `never` check still compiles, and a third source format would break it. `ContractSourceProvider` is told apart by `format`, not `kind`, so `pnpm api:sets` does not read it, and `unexported-sets.md` does not list it.
- `ArgTypeKind` is opened, but nothing in the repository uses it except its export. Users narrow an exported `ArgType` by its `kind`, and `ArgType` is built from `ArgTypeVariant`, whose kinds are closed literals. Commit 4c1c6a959d decided "ArgTypeKind is closed" with a reason; commit 805b47bd00 opened it without recording why the earlier reason no longer held.
- The extension upgrade instruction tells extension authors that "an argument type's kind (`ArgTypeKind`)" and "`ContractSourceFormat`" may grow and need default branches. Their real switches, over `argType.kind` and `source.format`, are not affected, so the instruction gives a false sense of what changed.

Suggestion: decide the carrier, not just the name. For the contract source, either give `ContractSourceProvider`'s `format` a way to be open (for example type the published `contract.source.format` as `ContractSourceFormat`), or declare the provider union closed with a reason. For argument types, `ArgTypeVariant` is already in slice 1c; say in `unexported-sets.md` that `ArgTypeKind` is opened ahead of it and protects nothing until then, or revert `ArgTypeKind` to the earlier decision until 1c decides both together. Extend slice 1c to sets told apart by a property other than `kind`, and list `ContractSourceProvider`.

### F03 (medium): the check counts a set as open when only a second property has the sentinel

Location: `scripts/public-api/value-sets.mjs`, `shapeOfMembers` (the `hasSentinelProperty` branch).

Issue: a member with any property other than `kind` set to `'%future added value'` makes the whole set open, and its `kind` values are skipped. ADR 341 says that member is in addition to the `kind` sentinel: "each such `kind` also gets a member whose second property is `'%future added value'`, so a switch over the second property needs a default branch as well." I confirmed the gap. `findValueSets` reports this set as open:

```ts
type S = { kind: 'a'; entity: 'm' } | { kind: 'b'; entity: 'n' } | { kind: 'b'; entity: '%future added value' };
```

and `tsc` compiles `switch (v.kind) { case 'a': …; case 'b': …; default: { const n: never = v; } }` over it. Adding a kind `'c'` later breaks that user, and the check never said so. Today's sets are fine: `ResolvedMigrationStatement` and `MigrationStatementJson` also carry a `kind` sentinel, and `ResolvedRenameStatement` has a single `kind`. The gap is for the next set written this way. ADR 341's "How it is checked" sentence ("with a member whose `kind` or other property is the sentinel read as the catch-all") describes the gap as intended, which contradicts its own catch-all section.

Suggestion: count a second-property sentinel as making the set open on `kind` only when the set has one `kind` value, or when a `kind` sentinel is also present; otherwise report the set as closed on `kind`. Add a test with the union above. Align the ADR sentence.

### F04 (medium): a sentinel reaches a position where users pass a column default in

Location: `packages/1-framework/0-foundation/contract/src/types.ts` (`ColumnDefault`); `packages/2-sql-family/2-authoring/contract-ts/src/contract-dsl.ts` (`DefaultArgumentOf`, `toColumnDefault`).

Issue: ADR 341 says of the object sentinel: "It suits only a union users receive: on one they pass in, it would let them pass a value that cannot exist." `ColumnDefault` now carries `{ readonly kind: '%future added value' }`, and the TypeScript builder's `.default(value)` accepts `DefaultLiteralOf<State> | ColumnDefault | SqlExpression`. So `.default({ kind: '%future added value' })` now compiles on an `Int` column, where before this pull request an object did not. At run time `isColumnDefault` rejects it and `toColumnDefault` treats it as a literal value for the codec. The ADR's both-ways rule says a writer of a both-ways set "loses the compiler's check of its spelling", but it does not say what happens to a both-ways union of objects, where the writer can now write the sentinel itself. `ContractFieldType` (a constraint of the Mongo field builders' type parameter) and `PslAttributeArgument` (written by a target's `inferPslContract`) are in the same position.

Suggestion: in positions where users or extensions write the value, accept the set without the sentinel (`Exclude<ColumnDefault, { readonly kind: '%future added value' }>`, or a named writer type), and state in ADR 341's both-ways paragraph that the writer's side of a union of objects excludes the sentinel. That costs one `Exclude` per writer position, not the second set of exports the ADR rejects.

### F05 (low): a closed reason contradicts ADR 341's rule for type parameters

Location: `value-sets.json`, `@prisma/orm-framework` `AuthoringNamespaceKey`.

Issue: the reason ends "A new namespace changes what every pack may contribute, so it is a major change." ADR 341 says a type parameter "may gain a value within a major only when no exported type makes users supply something for every value". The only exported type that users supply against it is `authoring?: { readonly [K in AuthoringNamespaceKey]?: unknown }`, whose keys are optional. `AuthoringNamespaceByKey`, which has a required member per key, is not exported. So by the ADR's own rule a new namespace is not a break, and the reason states a consequence the code does not have.

Suggestion: drop the last sentence, or replace it with what is true: "Packs supply each namespace optionally, so a new key breaks no pack."

### F06 (low): `CheckExpectation.expects` is opened, while the same meaning is declared closed elsewhere

Location: `control-migration-types.ts` (`CheckExpectation.expects: 'absent' | 'present' | (string & {})`); `value-sets.json` entries `MongoDmlCheck.expect` and `MongoMigrationCheck.expect`.

Issue: the MongoDB entries close `'exists' | 'notExists'` as "Fixed by its meaning: a check expects a match or no match." `CheckExpectation.expects` is the framework's statement of the same thing, absence or presence of an object, and ADR 341 now names "the two answers to a yes-or-no question" as complete by its nature. Opening it costs every reader of a failed check a default branch for a value that cannot exist, and the two decisions cannot both follow the ADR.

Suggestion: declare `CheckExpectation.expects` closed with the same reason, and remove the default branches added to `failedPrecheckWhy` and `failedPostcheckWhy`, or reopen the MongoDB entries if a third expectation is in fact possible.

### F07 (low): one default over an object union does not check that every kind is handled

Location: `packages/1-framework/1-core/framework-components/src/control/migration-statements.ts`, `renameStatementJson` and `futureStatement`.

Issue: ADR 341 says "For a union of objects, each default assigns the value to the sentinel's type, so a kind our own code forgets to handle is still a compile error for us." `renameStatementJson`'s `default: throw futureStatement(statement)` passes the statement to a function typed `{ kind: string; entity: string }`, so a rename entity added without a `case` compiles and fails at run time with an `InternalError`. The other defaults in the pull request do the assignment (`const later: '%future added value' = …`).

Suggestion: `default: { const later: '%future added value' = statement.entity; throw futureStatement(statement); }`, or type `futureStatement`'s parameter by the sentinel members.

### F08 (low): ADR 341's new consequence about `===` overstates what TypeScript does

Location: ADR 341, Consequences, third bullet.

Issue: it says that inside `if (code === 'A' || code === 'B')`, "`code` still has the type of the whole open set". `tsc` narrows it to `(string & {}) | 'A' | 'B'`: the other named values are removed and only the catch-all stays. The conclusion (passing it to a parameter typed with only the named values needs a guard) is right; the stated reason is not.

Suggestion: "`code` still includes the catch-all member, because `string & {}` can also equal `'A'`."

### F09 (low): ADR 341 text no longer matches the decisions in this pull request

Location: ADR 341, "What decides a set's kind".

Issue:

- "The unions of syntax-tree nodes are closed because an extension adds an operation, raw SQL or a raw command, never a node kind." That reason is about query syntax trees. This pull request opens the PSL syntax tree's `SyntaxKind`, `TokenKind`, `PslSymbol` and `ScopeResolution`, with good reason, and `GreenElement`'s entry says "New syntax adds a SyntaxKind or a TokenKind, which are open." A reader of the ADR alone would close them.
- The closed ground "when a new value would break code that users write against it today, such as a visitor or a target's renderer" is circular as written: adding a value to any closed set breaks an exhaustive switch, and an open set breaks nothing by definition. The visitor case has a real reason (a required method per kind). The renderer case does not distinguish `BinaryOp` (closed: a target's renderer handles each value) from `ResolvedMigrationStatement` (opened here, although a target's planner handles each statement too, and now refuses an unknown one).
- `ControlPolicy` is closed because ADR 224 fixes its four values. ADR 224 says "A new value is a deliberate framework-level change, made only when a concrete need for a fifth posture appears", and does not say that change waits for a major. After this pull request it does, and neither ADR says so, while ADR 341 states the same cost for `WindowFn` ("a new window function such as `lag` waits for 9.0").

Suggestion: say "query syntax trees" and add a line that PSL syntax kinds are open because new PSL syntax may add kinds. Restate the renderer ground as the test it really applies (every implementation must do something specific for each value and no default can do it), and check that the test separates operators from statements, or say why it does not. Update ADR 224 in place to say a fifth control policy waits for a major version.

### F10 (low): ADR 341 does not tell users what a catch-all member does to a table keyed by the set

Location: ADR 341, Consequences; `packages/1-framework/3-tooling/cli/src/orm/db/schema-part-span.ts`.

Issue: a `Record<OpenSet, V>` gains an index signature: its named keys stay required, but any string key is accepted, and indexing it with a received value types as `V` even when the value is a later one and the lookup returns `undefined`. The pull request handles this correctly in its own code (`partSpan` checks `Object.hasOwn` before reading `PART_TONES`; the parser's `LIST_CLOSERS` is `Partial`). No exported type is a mapped type over a set this pull request opens, which I checked in every `api.txt`. But application and extension code that keeps such a table (a tone per `SchemaLabelPartRole`, a message per error code) gets no compiler help, and the upgrade instructions do not mention it.

Suggestion: add a consequence to ADR 341 and a sentence to both upgrade instructions: a table keyed by an open set may miss a later value, so check the key is present before reading it.

### F11 (low): the plan still describes the removed `pending` status and a narrower rule

Location: `projects/ga-compat-additions/plan.md`, slice 1.

Issue: slice 1 still says "Before the cut of 8.0, `packages/9-public/value-sets.json` has no entry with status `pending`. This is item 22 of `planning/rollout-8.0.md`." This pull request removes the status from the check, ADR 341 and the docs. The same slice says "A set stays closed only when it is complete by its nature or another tool's protocol fixes it", which drops the grounds ADR 341 keeps (fixed outside the release, a decision record, a visitor). With `pending` gone, nothing in CI stops 8.0 being cut before slice 1c, which the plan says must merge first.

Suggestion: replace the `pending` bullet with the requirement that slice 1c merges before 8.0, and point rollout item 22 at slice 1c. Make the closed-set bullet point at ADR 341 instead of restating a subset of it.

### F12 (information): changes outside the slice's stated scope

Location: `packages/0-config/tsdown/shell-build.ts` (`crossShellImportOf`), `packages/0-config/publish-surface`; the new error `MIGRATION.PLAN_ANSWER_INVALID`.

Issue: plan slice 1b limits the change to declaring the framework's sets and giving its code default branches. The build-tool check that refuses a cross-shell import of an unpublished path was added for a framework helper that was later removed, and stays as a general build fix. The new error code follows from ADR 341 ("A path a user can reach returns an ordinary error"), because an `answerQuestions` callback is the caller's code and can now return a verb the release does not list. Both are sound; neither is a set declaration.

Suggestion: name both in the pull request description, with their reasons, so a reviewer does not take them for part of the set work.

## Checked and found sound

- Closed reasons citing `@prisma/cli-engine`: its 0.10.4 protocol declarations type `severity` as `"error" | "warn" | "info"` and `NextAction.kind` as the five values the entries quote.
- `CodecTrait` (ADR 214: "closed for the built-in trait set so the trait-gated synthesis can reason exhaustively") and `ControlPolicy` (ADR 224: "fixed, framework-defined vocabulary of four values") are quoted accurately and are closed in the code.
- The completeness reasons for `ContractToOneRelation.cardinality`, `ContractEmbedRelation.cardinality`, `ExpectationFailureReason`, `MigrationPlannerResult`, `ParsedWrittenScalar`, `ValueTypeSide`, `ToOneRelationNullabilityContradiction`, `MarkerDatabasePoliciesComparison` and `GreenElement` hold.
- Sets read from stored formats (policies, column defaults, statements) are refused at the reader in an earlier release (`type.enumerated` for policies, `isColumnDefault` for defaults), so the `InternalError` defaults behind them are unreachable in the same release, as ADR 341 requires. This follows section 6.1 of the policy: an earlier release may refuse what a later one stored.
- `RuntimeMode` and `RuntimeExecuteOptions.scope` stay inputs while middleware receive `ActivityContext.mode` and `.scope` open, and `ActivityRoute.scope` keeps the input type. The `Activity` sentinel has no hyphen, so it cannot collide with a client kind (ADR 271).
- No exported mapped or conditional type is built over a set this pull request opens.

## Round 2

Reviewed: `git diff b04832a5d6 06e846b454` (eight fix commits after the merge with main), tip `06e846b454`. Lens: architect.

Read: ADR 341 and ADR 224 in full, ADR 336's section on recording breaks, `docs/Public API Compatibility.md` ("Sets of values", "Recording a break you mean", the removed-codes rules), `plan.md`, `unexported-sets.md`, the round-1 reviews, the pull request description, and `wip/fx/rebuild-records.mjs`.

Ran: `node scripts/public-api/value-sets.mjs` (298 sets, all open or declared), `node --test` on `value-sets.test.mjs` and `records.test.mjs` (39 pass), `pnpm check:error-reference` (444 codes listed), and a `findValueSets` probe for R2-F07 in the code review.

### The two new mechanisms

- **The check that refuses two records of the same break** (`refuseTwins` in `records.mjs`). It is needed: round 1 found 174 such pairs, and the release notes list one break per record. It follows an existing pattern: the removed-error-codes file already fails when "another record is for the same code". It is documented where record rules are documented, step 3 of "Recording a break you mean". ADR 336 does not list per-file record rules, so it needs no change. No break file at the tip has two records for the same path, export and test, so the key is not too narrow in practice.
- **`MIGRATION.SCAFFOLD_RUNTIME_UNKNOWN`**. It is needed: `shebangLineFor` is published and takes the now-open `ScaffoldRuntime`, so a user can pass any string, and ADR 341 says a path a user can reach returns an ordinary error. It uses `MigrationToolsError` with `why`, `fix` and `meta` like its neighbours, has an entry in the error reference, and the completeness check passes.

### R2-F01 (medium): `ArgTypeKind`'s closed reason fits none of ADR 341's grounds, and its provisional status is recorded nowhere

Location: `packages/9-public/value-sets.json`, entry `@prisma/orm-framework` `ArgTypeKind`; `plan.md` slice 1c; `unexported-sets.md`.

Issue: the reason says every reader of a signature, "the spec interpreter and the language server among them", handles each kind, "so it is added only in a major version". Those readers are our own code. ADR 341 says "A set is not closed only because adding a value would be our own change", and its implementation ground needs "a refusal in a default branch would fail in the user's running application", which a signature reader does not do. This is the circular ground round 1 (F09) asked the ADR to drop, now used in a declaration. The commit message gives the real reason, "closed again until its carrier ArgTypeVariant is decided with it", but neither the entry, the plan nor `unexported-sets.md` says so. Slice 1c lists `ArgTypeVariant` but not `ArgTypeKind`, so nothing brings the decision back.

Suggestion: reword the reason to what is true, for example "Its values are the kinds of ArgTypeVariant, which slice 1c decides; it is decided with it." Add `ArgTypeKind` beside `ArgTypeVariant` in slice 1c's list, so 1c either opens both or closes both with a ground from ADR 341.

### R2-F02 (low): ADR 224's new sentence gives a reason that would close every set, and names a verifier targets do not own

Location: ADR 224, "The vocabulary", last sentence.

Issue: "Code outside our packages, such as a target's verifier or an application reading a contract, may also handle each value, so the type of the vocabulary is closed". Outside code may handle each value of any set, error codes included; ADR 341 opens those anyway, so this reason does not explain why this set differs. "A target's verifier" also contradicts the same ADR's "Family-owned dispatch, target-supplied hooks": the dispatch on policy lives on the family's base, and a target supplies only `normalizeDefault`. The ADR already has the real reason, in its first alternative: an open set "forces every framework-level consumer to handle an unknown it cannot reason about". A consumer cannot pick a safe default for an unknown posture, because guessing wrong either writes DDL into an object the framework must not touch or skips one it owns.

Suggestion: replace the sentence with that reason, and name the outside consumers truthfully: a family package released on its own, or a tool or application reading a contract. Keep "a fifth value waits for a major version".

### R2-F03 (medium, for the description): the pull request description describes a helper and an export that no longer exist

Location: pull request description, section "A build check, and one new export".

Issue: it says `blockOfAliasBase` "now lives once in the PSL parser" and that `@prisma/orm-framework` "gains one export: `./psl-parser/type-alias-base`". Neither exists at the tip: no package source mentions `blockOfAliasBase`, and `type-alias-base` is in neither the package's `package.json` nor its `api.txt`. Round-1 F12 (name the build-tool change and the plan-answer error with their reasons) is also still open. The description also does not name the two things this round added: the records check and `MIGRATION.SCAFFOLD_RUNTIME_UNKNOWN`. The pull request is a draft, so this is not yet misleading a reviewer, but it must be rewritten before it is marked ready.

Suggestion: describe the build check by the failure it now catches (an import of a path the publishing package does not export), without the helper, and drop "one new export". Name the records check, the new error code and the plan-answer error, each with its reason.

### R2-F04 (information): a closed set carries a nested set the check does not read

Location: `value-sets.json` `InstalledSpacePosition` (closed, complete by its nature); `classify-installed-space-row.ts`.

Issue: the `unreachable` member carries `reason: 'laterMajor' | 'unknownContract'`. The `kind` is complete by its nature, but the reasons a database is unreachable are not obviously so, and users receive them through `classifyInstalledSpaceRow`. The check reads a property's set only on a single-member alias or on a class or interface, so it does not see this one. It came with main, not this pull request.

Suggestion: add "a set on a property of one member of a union" to slice 1c's list of shapes the check does not read, with this one as the example.

### Round-1 findings

| Finding | Status | Agree | Note |
| --- | --- | --- | --- |
| F01 `mode` reasons call the result closed | Fixed | Yes | Both reasons now say the result's mode is open. |
| F02 `ContractSourceFormat` and `ArgTypeKind` opened on the wrong carrier | Partly fixed | Partly | `ArgTypeKind` is closed again and gone from the extension instruction; `ContractSourceProvider` is in slice 1c and `unexported-sets.md`. The new closed reason is wrong (R2-F01). The app instruction still lists `ContractSourceFormat`, which no type an app receives uses (code review R2-F10). |
| F03 second-property sentinel opens a multi-kind set | Fixed | Yes | A residual gap in the value count is code review R2-F07. |
| F04 sentinel in a writer position | Judged wrong; ADR now accepts the cost | Yes | A parameter without the sentinel would reject a column default read from a contract and passed on. The ADR's both-ways paragraph now says so. |
| F05 `AuthoringNamespaceKey` reason | Fixed | Yes | |
| F06 `CheckExpectation.expects` opened | Fixed in code | Yes | 16 break records still say it gained a catch-all (code review R2-F05). |
| F07 `renameStatementJson` default | Fixed | Yes | `futureStatement` now takes only sentinel members, so by its types a rename entity without a `case` no longer compiles. |
| F08 ADR 341 on `===` | Fixed | Yes | |
| F09 ADR 341 grounds; ADR 224 | Fixed | Mostly | "Query syntax trees", PSL kinds open, the renderer ground restated with the planning-time refusal that separates statements from operators. ADR 224's added reason is weak (R2-F02). |
| F10 table keyed by an open set | Fixed | Yes | ADR consequence and both upgrade instructions. |
| F11 plan's `pending` rule | Fixed | Yes | |
| F12 changes outside the slice in the description | Not fixed | Yes | The description is now also out of date (R2-F03). |

I checked the ADR 341 and ADR 224 diffs line by line: every removed line has a rewritten replacement, and no other text was deleted.
