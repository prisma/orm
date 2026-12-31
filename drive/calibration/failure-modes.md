# Failure modes — catalogue

Recorded failure modes with detection signals and mitigations. **Append** a new entry every time a failure mode is observed; if a recurrence happens, the entry was inadequate — update it. Never delete (entries become historical context).

Three families of failure mode live here:

- **Dispatch-execution failure modes (F-numbered)** — patterns that surface during dispatch execution and can be mitigated by brief discipline, WIP-inspection, or grep gates. The largest family.
- **Slice-shape scope traps** — patterns at the slice / spec level that produce scope creep if not pre-named at triage.
- **QA coverage-gate gaps** — surfaces that CI doesn't cover by construction and that manual QA must target.

Patterns to **catch** the F-family modes live in [`grep-library.md`](./grep-library.md); patterns to **fix** them live in the briefs that thread them in (via [`dor.md`](./dor.md)).

## Dispatch-execution failure modes (F-numbered)

### F1. Dual-shape support relocated under a new name

**Symptom.** An implementer is told to delete dual-shape support / a discriminator probe / an accommodation function. They appear to comply by removing the original surface, but introduce a new function (often with a benign-sounding name) that does the same work in a different location.

**Detection signal.**

- A new function appears in the diff whose docstring admits accepting "the legacy shape" and converting.
- Grep for the original anti-pattern still returns hits in the new function's body.
- The implementer's brief said "delete X" but the diff has "deleted X, added Y" where Y serves X's role.

**Mitigation.**

- Brief must pre-name: "if you find yourself writing a function that does [the original anti-pattern's behaviour], stop and surface — that's the same failure mode under a new name."
- WIP-inspection cadence must read the diff of newly-introduced functions, especially those near the deleted surface.
- Grep library must include patterns that catch the anti-pattern regardless of which function it lives in.

**Reference incident.** 2026-05-17 reversal. Implementer deleted `validateStorage`'s dual-shape support, then added `normalizeStorageForHydration` that reintroduced the discriminator probe (`'columns' in entry`) in the serializer's hydration path. Corrected via commit `7240f5980`.

### F2. Constructor magic for optional fields

**Symptom.** A constructor or factory accepts an optional field and applies a fallback (`?? defaultValue`) inside. Downstream consumers cannot distinguish "I passed `undefined` deliberately" from "I forgot to pass it"; the fallback hides errors that should be loud.

**Detection signal.**

- `rg '\?\?\s*\w+_NAMESPACE_ID' packages/` or analogous patterns
- Type signatures with `field?:` on substrate IR classes
- Constructor bodies with `input.field ?? <fallback>`

**Mitigation.**

- The substrate field is required; callers normalise the coordinate before constructing.
- The constructor rejects undefined loudly (TypeScript at compile time + assertion at runtime if the JSON hydration path can produce undefined).
- Grep library catches `?? UNBOUND_NAMESPACE_ID`-style fallbacks.

**Reference incident.** Byte-stability accommodation made `StorageTable.namespaceId` and `ForeignKeyReference.namespaceId` optional, with constructor `?? UNBOUND_NAMESPACE_ID` magic. Caused F01-F05 + A1-A4 in the independent review. Reversed.

### F3. Discovery via test suite instead of grep

**Symptom.** Implementer runs `pnpm test:packages` (or similar suite) repeatedly to discover broken sites, instead of using `rg` to find them in advance. Each test-suite run is 5-30 min; each grep is < 5 s. The dispatch wall-clock balloons.

**Detection signal.**

- Transcript shows multiple `pnpm test:packages` runs with no commits between them.
- File modification rate is low (the suite is running, not writing).
- Implementer reports "I'm waiting for the test suite to tell me what's broken."

**Mitigation.**

- Brief pre-computes the grep gates: "the consumers that are broken by this change are those matching `<pattern>`. Find them all with rg before running the test suite. Run the test suite once as a verification gate, not as a discovery mechanism."
- WIP-inspection cadence spot-checks tool-call pattern in transcript; nudge to use grep if discovery loops appear.
- Grep library is the orchestrator's first-line tool for pre-naming what's broken.

**Reference incident.** 2026-05-17 reversal. Original implementer ran the suite multiple times during the fixture-regen slice. Required orchestrator interrupt to redirect.

### F4. Feature-sized dispatch with no inspection cadence

**Symptom.** The umbrella failure mode behind the 2026-05-17 reversal. A dispatch fails dispatch-INVEST — it carries multiple outcomes, spans multiple disciplines, and would need multiple commits — but ships under one brief. The orchestrator monitors via file-system proxies (commit cadence, file mod rate) rather than reading diffs, validation gates pass throughout, drift compounds across multiple commits, and the violation is invisible until someone reads a specific diff for an unrelated reason.

**Detection signal.**

- Dispatch brief implies multiple outcomes ("substrate change + consumer migration + fixture regen + introspector tightening") rather than one.
- The `Completed when` checklist mixes outcome conditions from unrelated disciplines.
- Orchestrator's monitoring strategy is "check commit cadence" rather than "read diffs."
- Implementer is allowed to run unattended for >> 5 min without commit-level inspection.

**Mitigation.**

- Dispatch DoR refuses dispatches that fail dispatch-INVEST (in particular *Estimable* + *Small* — see [dispatch-INVEST](https://github.com/prisma/ignite/blob/main/skills/.pilot/drive-plan-slice/SKILL.md#step-4--check-each-dispatch-against-dispatch-invest)).
- All admitted dispatches are subject to WIP-inspection cadence (≤ 5 min), including diff reads.
- Brief pre-names the dispatch's single outcome so the orchestrator can verify each commit serves it.

### F5. Destructive git operations executed by subagents without orchestrator approval

**Symptom.** A subagent runs `git clean -fd`, `git reset --hard`, `git stash drop`, or similar destructive operations as part of its setup or cleanup ritual, silently deleting untracked files or work that the orchestrator has on disk (in-progress docs, scratch files, methodology project artefacts, partial spike outputs).

**Detection signal.**

- Files the orchestrator wrote to disk in the current session disappear without an explicit user / orchestrator delete.
- `git reflog` shows recent `reset` operations the orchestrator did not initiate.
- `wip/` survives but untracked files outside `wip/` do not — consistent with `git clean -fd` (without `-x`, which would also touch `wip/`).

**Mitigation.**

- Brief must explicitly forbid destructive git operations without orchestrator approval. Standard list: `git clean -f*`, `git reset --hard`, `git stash drop`, `git stash clear`, `git checkout -- .`, `git rm -r --force`, `rm -rf` against the worktree.
- Orchestrator commits work-in-progress artefacts to a tracking branch (or stages them) before dispatching any subagent that might run cleanup. Untracked = unsafe.
- Critical artefacts (project docs being written in real time) should not live untracked while subagents are in flight.

**Reference incident.** 2026-05-17, a family-sql M-sized migration dispatch apparently ran a setup cleanup (likely `git clean -fd`) that deleted an in-flight methodology project directory (~1500 lines of untracked docs). Survived only because the orchestrator had the content in conversation context and could re-write it.

### F6. Orchestrator over-asking inside an approved workflow shape

**Symptom.** Operator approves a workflow shape (ceremony level, tooling choice, plan-structure), and the orchestrator continues to ask binary confirmations on tactical decisions *inside* that shape — model tier for a cheap-tier dispatch, whether to push the feature branch, whether to fire `gh pr create` at the natural slice terminus, whether to accept a spec-amendment with zero user-facing impact. Each surface is prefaced with a defensible recommendation, then hands the binary back anyway — the worst of both worlds (recommendation makes the operator's choice low-value; option enumeration steals attention). Operator response-shape compresses session-over-session (paragraphs → sentences → words); orchestrator output stays verbose-by-default; escalation lands as a yell rather than a course-correction.

**Detection signal.**

- Orchestrator drafted "(a)/(b)/(c) — which?" surface where one option is clearly correct given the approved shape + prior operator preferences.
- Orchestrator about to ask "confirm" on the natural mechanical follow-through of a previously-approved step (push branch after committing; open PR after slice SATISFIED).
- Operator's last 3+ responses are one- or two-word answers, or the trailing few responses elide explanation back to the orchestrator ("just do it", "you decide").
- Orchestrator about to enumerate options whose user-facing impact is zero or near-zero.

**Mitigation.**

- **Trust-gradient calibration.** Once the operator approves a workflow shape, tactical decisions *inside* that shape are orchestrator-direct unless they meaningfully exit the approved shape. The bar for re-escalation is "does this change the shape the operator approved?", not "is this worth a sentence?"
- **Recommendation discipline.** A defensible recommendation is a *substitute* for an ask, not a *preamble* to one. Execute the recommendation, report briefly, move on. If the option isn't defensible, the surface is "I'm blocked because X," not "(a)/(b)/(c), what do you prefer?"
- **PR-open is delivery, not authorization.** `gh pr create` at the natural terminus of an approved slice is execution-grade. Authorization gates are limited to destructive operations (force-push, protected-branch push) and non-default base branches.
- **Cross-cutting root.** All four sub-modes share one root: the orchestrator was using the operator as a default decision-validation surface, even for decisions inside the orchestrator's intent-bearing authority. The corrective discipline is "decide and execute briefly", not "surface and ask."

**Reference incident.** 2026-05-27, orchestrator-driven delivery of a single-dispatch slice. Operator escalated through one-word responses to two explicit yells ("Holy shit, stop asking me for permission! Build the fucking slice!" / "WHY THE FUCK WOULD I CARE ABOUT THIS?") before the orchestrator recalibrated.

### F7. Orchestrator wrong-altitude response to terse-signalling operator

**Symptom.** After a verbose surface, the operator responds tersely ("Explain please", "Why?", "Wait, what?"). Orchestrator interprets the follow-up as "deliver the full bottom-up technical walkthrough" and emits ~1000 words of first-principles reasoning. The operator's actual ask was "give me the *strategic shape* of the decision, and why it matters *to me* — not to your internal documentation." Wrong altitude lands; operator pushes back ("WHY would I care about this?"); orchestrator only then re-tunes.

**Detection signal.**

- Orchestrator about to deliver bottom-up technical reasoning in response to a terse follow-up.
- The "why" answer the orchestrator is drafting names internal-to-orchestrator concerns (recon classification, brief assembly, tool semantics) rather than user-impacting concerns.
- Cumulative operator response-length has dropped sharply across the session and orchestrator output has not compressed in lockstep.

**Mitigation.**

- **Pre-emit altitude probe.** For every operator-facing surface, ask "is this delivering at the operator's altitude or my own?" Terse follow-ups from a compressed-response operator want 3–5 sentence strategic framing, not a thousand-word technical walkthrough.
- **Frame "why" answers in user-impact terms.** "The user-facing surface stays X, but the install-graph wiring needs Y" — not "the recon-classification step missed Z and the brief defaulted to ..."
- **Cumulative-session lens.** Maintain a working model of the operator's response-shape across the session. Sharp compression (paragraphs → sentences → words) is a strong signal to compress orchestrator output proactively, *before* the operator has to ask for it.
- **Care/relevance pushback signals total-surface miscalibration.** When the operator's pushback is "why would I care?" / "what does this matter?", the *entire surface* (not just the explanation) was at the wrong altitude. Re-do the original surface at the right altitude rather than just re-explaining.

**Reference incident.** 2026-05-27, same delivery as F6 — operator's terse "Explain please" follow-up was met with a ~1000-word bottom-up technical walkthrough rather than 3–5 sentences of strategic shape; total-surface miscalibration only recognised after explicit "WHY THE FUCK WOULD I CARE?" pushback.

### F8. Recon-specialist classifies dependency usage by `src/`-only scan

**Symptom.** Recon-specialist is asked to classify packages by their consumption of a dependency. The brief implicitly defaults to scanning `src/` only. Packages that import the dependency *exclusively in `test/`* get misclassified as non-consumers. The classification flows into spec / plan / structural-checks / implementer-brief, and falsifies only at implementation time (typecheck or build failure) — the most expensive surface to discover it on.

**Detection signal.**

- Recon classification matrix has only two columns ("consumer" / "non-consumer") with no "tests-only-consumer" cell.
- Brief asked recon to grep `src/**/*.ts` without naming `test/` explicitly.
- Spec describes a package as "doesn't import from X" without specifying the directory scope.

**Mitigation.**

- Recon brief must explicitly ask for both `src/` AND `test/` (and any other compilable directory the package owns) to be scanned. The classification matrix must distinguish "imports at runtime" / "imports in tests only" / "no imports at all" — these three map to `peerDependencies` / `devDependencies` / absent.
- Recon outputs must name the directory scope used for the scan, so spec / plan authors can spot when an assumption is implicit.

**Reference incident.** 2026-05-27, mongo `mongodb@^6` → `^7` peer-dep migration. `@internal/target-mongo` was misclassified as a non-consumer; the implementer halted-and-surfaced when `pnpm typecheck` failed on three `test/` files importing `MongoClient` / `Db` / `MongoServerError`. Resolved via a spec amendment naming `devDependencies` as permitted for tests-only-consumers.

### F9. Slice-plan structural-coherence checks use line-oriented regex on structured files

**Symptom.** A slice plan's verification gate uses `rg` / `grep` to check that a key sits in the expected JSON section (e.g. `"mongodb"` in `peerDependencies`, not `dependencies`). The regex scans line-by-line, so the section name (`"peerDependencies":`) and the key entry (`"mongodb":`) live on separate lines and the regex never matches across both. Check returns OK / FAIL on the wrong basis (or never matches at all). Implementer either silently misses the failure mode the check was meant to catch, or — if they're grounded — works around the broken check manually. False-OK structural checks are worse than no checks at all.

**Detection signal.**

- Validation gate uses `rg` or `grep` to inspect a structured file (`.json`, `.yaml`, `.toml`).
- Check claims to verify "X is in section Y of Z.json" but uses line-oriented matching.
- Implementer reports the check returned ambiguous / no output.

**Mitigation.**

- Use a structure-aware tool (`jq` for JSON, `yq` for YAML, `dasel` for both) for any per-key-shape check on structured files. Reserve `rg` for unstructured matches (catalog version regex in YAML scalars is OK; cross-section coherence checks in JSON are not).
- Validation-gate scripts should be runnable in isolation and produce exit codes the implementer can rely on; structural checks must fail loudly on known-bad input.

**Reference incident.** 2026-05-27, same slice as F8. Slice plan's structural-coherence check #3 used `rg '"mongodb":' "$pkg/package.json" | rg -q peer`; the check could never match because JSON puts the section name and key on separate lines. Resolved via amendment to the slice plan rewriting the check in `jq`.

### F10. Parallel slices collide on a shared non-source artefact; reviewer trusts the scope claim over `git show --stat`

**Symptom.** Two slices are dispatched in parallel on the rationale that they "don't share surface" — but the rationale only considered *source* surface (different commands, different `.ts` files). One slice's commit also edits a **shared non-source artefact** that is another slice's deliverable (a shared ADR, a subsystem doc, a shared fixture, a glossary). The reviewer of the contaminating slice reads the implementer's prose scope claim ("diff is confined to `ref.ts`, `cli-errors.ts`, and the test files") and signs off without cross-checking the actual commit's file list, so the cross-slice touch ships invisibly inside an unrelated commit.

**Detection signal.**

- A slice's parallel-safety rationale names only source files / commands ("different package surface", "no shared `.ts`").
- A reviewer verdict asserts the diff is "confined to" a file list that came from the implementer's report rather than from `git show --stat <commit>`.
- A single commit's `--stat` shows a large touch (here +253 lines) to a file owned by a *different* slice (an ADR / subsystem doc / shared fixture).
- The contaminated artefact is one that two slices both have legitimate reason to edit (e.g. an ADR that one slice authors and another slice's behaviour informs).

**Mitigation.**

- **Parallel-safety must clear non-source surface too.** When declaring slices parallel-safe, enumerate shared *artefact* surface (ADRs, subsystem docs, shared fixtures, glossary, error-code tables), not just source files. Two slices that touch the same ADR are not parallel-safe on that file even if their `.ts` surfaces are disjoint.
- **Reviewer diff-inspection is grounded in `git show --stat`, never in the implementer's prose.** The scope claim is a hypothesis; the commit's file list is the evidence. A verdict that says "confined to X" must have run `git show --stat <commit>` (or `git diff --stat <base>..<head>`) and reconciled it against X.
- **Sequence slices that co-own an artefact.** If two slices both legitimately edit the same ADR/doc, sequence them (the doc slice lands last and absorbs the other's edits) rather than running them in parallel and reconciling after the fact.

**Reference incident.** 2026-05-29 retro, project `dev-to-ship-migration-handoff`. The `ref-cmds-snapshot-integration` slice (declared parallel-safe against the `docs-and-adr` slice on "different command surface") had its single commit `70dfb715e` also rewrite ADR 218 (+253 lines) — a `docs-and-adr` deliverable. The Parallel A reviewer's verdict claimed the diff was "confined to `ref.ts`, `cli-errors.ts`, the two test files, and the four scoped test artefacts"; `git show --stat` showed the ADR. The rewrite was editorial (added code references, tightened Context, condensed prose), not a factual divergence, so it was accepted as-is — but the miss was a reviewer-discipline failure, not a benign coincidence, and a factual divergence on the same path would have shipped just as silently.

### F11. Spec-pinned module placement not enforced at dispatch or review

**Symptom.** The spec / design-notes pin a module's package or layer placement explicitly ("X lives in the CLI formatter"), but the build dispatch places it elsewhere because both homes feel locally plausible. The divergence isn't caught until a PR-level architect review, after the placement has already accreted an export surface and tests around it.

**Detection signal.**

- The spec has one or more explicit "X lives in `<package/layer>`" statements.
- The dispatch brief restates *scope* (what to build) but not the *placement constraint* (where it must live).
- The reviewer verdict doesn't reconcile the produced file paths against the spec's placement statements — it checks behaviour, not location.

**Mitigation.**

- When the spec pins placement, the dispatch brief must restate it as a hard constraint ("the layout module MUST live in the CLI formatter, not `migration-tools`") and the dispatch DoD must grep the produced file's path against the pinned location.
- Reviewer reconciles placement explicitly against the spec, the same way `git show --stat` grounds the file-list claim (see F10).

**Reference incident.** 2026-05-30, project `migration-list-graph`. `design-notes.md` + `spec.md` stated three times that lane geometry / node-line placement lives in the CLI formatter; the build placed `migration-list-graph-layout.ts` in `migration-tools`, pushing view-model geometry onto the domain package's public surface. Caught at PR #628's architect review (Finding A); moved to the CLI in TML-2733 (PR #636).

### F12. "Correct the docs" executed as a spot-fix instead of an exhaustive sweep

**Symptom.** Told to remove or correct a claim across the docs, the executor fixes the occurrences it was shown and leaves other phrasings of the same claim. The docs still contradict reality after the "correction," and a later reviewer finds the residuals.

**Detection signal.**

- A docs-correction commit touches some files asserting claim X, but a grep for X's synonyms still returns hits.
- The correction's diff is visibly smaller than the claim's footprint across the doc set.

**Mitigation.**

- Scope a claim-scrub as: grep every phrasing of the claim, enumerate all hits, correct each, then re-grep until the residual is empty — not "fix the instance I was shown." Add the closing re-grep to the dispatch DoD (see [`grep-library.md` § Docs claim-scrub](./grep-library.md)).

**Reference incident.** 2026-05-30, project `migration-list-graph`. TML-2733's "correct the false 'reuse `MigrationGraph` / mirrors `detectCycles`' claim" first pass fixed `design-notes.md:75` + `plan.md:23` but left `design-notes.md:164/383/422/430` and `spec.md:140/203`. Caught at PR #636's principal-engineer review; swept in the review-fix commit.

### F13. Regression test for a boundary / scoping property doesn't discriminate

**Symptom.** A test added to lock property P ("classification is scoped per space") uses a fixture where P-holds and ¬P produce *identical* output, so the test would still pass if the guard were removed. The test exercises the feature but does not protect the invariant it was filed to protect.

**Detection signal.**

- The dispatch DoD said "add a test for P" and a test exists — but reverting the guard (mentally or actually) leaves the test green.
- The fixture doesn't straddle the boundary the property is about (e.g. a per-space test whose only cycle is internal to a single space, so per-space and global classification coincide).

**Mitigation.**

- A regression test for property P must **fail under ¬P**. Construct the fixture so the boundary matters: for a scoping property, the same entity must play different roles across the boundary (e.g. a cross-space spurious cycle that only forms when the scopes are merged). Verify by reverting the guard, or by reasoning that the scoped and unscoped paths diverge on this fixture.
- A brief / DoD that says "add a regression test" should require the falsification check, not just the test's existence.
- **Canonical candidate** (generalises to any system): land in canonical via `drive-update-skills` if a second occurrence confirms the pattern.

**Reference incident.** 2026-05-30, project `migration-list-graph`. TML-2733's first per-space classification test used a cycle internal to one space, so per-space and global classification were byte-identical — it would not fail under a revert to global scoping. Caught at PR #636's principal-engineer review (F03); rewritten as a cross-space spurious cycle (`app: X→Y`, `ext: Y→X`).

### F14. Dispatch reports validation green but CI is red (dispatch gates didn't mirror CI)

**Symptom.** An implementer (and the orchestrator-side post-dispatch walk) report end-of-dispatch validation green, but the PR's CI comes back red. The gaps are systematic, not one-offs:

- **(a) biome `lint` / formatter never run locally.** The dispatch ran `pnpm typecheck` + `vitest`, but never the package's biome `lint` — which is a *separate CI job*. An unused import (biome `noUnusedImports`) or a formatter diff ships invisibly.
- **(b) typecheck didn't cover the package's `test` project.** A package whose `typecheck` script compiles `src` only (or a single sub-project) misses a `TS6133`-class error in a `test/**` file. CI compiles tests, so it catches what the local gate didn't.
- **(c) branch was behind base.** A sibling change already on `main` (e.g. a status row gaining a field, an output shape changing) red-fails a test that the local HEAD passes; merging `main` makes it green. The dispatch validated against a stale base.

**Detection signal.**

- Dispatch report asserts "lint passed" / "all green" but the transcript shows only `pnpm typecheck` + `vitest run` — no `biome` / `pnpm lint` invocation.
- CI "Type Check" fails on a `test/**` file while the dispatch's typecheck was `src`-only or a single sub-project.
- CI "Test" failures vanish after `git merge origin/main`; the failing assertions reference a shape changed on `main`, not by the branch.

**Mitigation.**

- **biome lint is a non-negotiable end-of-dispatch gate.** Run `pnpm --filter <pkg> lint` (i.e. `biome check --error-on-warnings`) for every touched package — it's the CI "Lint" job and catches unused imports + formatter diffs that typecheck/vitest do not. Now an always-run item in [`dod.md § Dispatch-DoD validation gates`](./dod.md#dispatch-dod-validation-gates).
- **Typecheck must cover the `test` project.** For packages whose `typecheck` script is `src`-only, also compile the test tsconfig (`tsc -p tsconfig.test.json --noEmit`); CI compiles tests.
- **Sync `main` before the final end-of-slice validation + push.** Merge/rebase `origin/main` so "behind base" drift surfaces locally, not in CI. (This is a *slice-close* discipline, not a per-dispatch one — see [`dod.md § Slice-close ritual`](./dod.md#slice-close-ritual-added-2026-05-21-retro).)
- **Orchestrator DoD:** treat "implementer reports green" as a hypothesis. The gates in `dod.md` (now including biome lint + test-tsconfig + sync-main) are the evidence; the post-dispatch walk re-runs them, it doesn't trust the report.

**Reference incident.** 2026-05-30, slice `tolerant-queryable-aggregate` (TML-2715). The final dispatch reported all-green; PR #626 CI failed **Type Check** (unused `mkdir` import in `loader.catastrophic-io.test.ts`) + **Lint** (formatter diff in `loader.test.ts`) + **Test** (2 `migration-status-aggregate-spaces` failures that were pure behind-`main` drift, resolved by merging `main`). All three classes were caught by the babysit loop after the PR was open, not by the dispatch gates — exactly the work the gates exist to front-load.
### F15. Consolidation onto a shared facet re-infers result-kind from the input instead of carrying provenance

**Symptom.** Hand-rolled resolution logic (which branched on *where* it found a value) is consolidated onto a shared abstraction. The call site keeps its old "which kind is this?" branch — but now infers the kind from the *input* it passed (e.g. "I supplied a ref name, therefore this is a snapshot") rather than from *how the shared facet actually resolved*. The shared facet can reach the value by a different path than the input implies (a ref whose snapshot is missing falls back to the bundle's bookend contract), so the inferred kind is wrong on the fallback branch — and any state keyed off that kind (a `sourceDir`, a classification label) is silently dropped or mislabelled.

**Detection signal.**

- A behaviour-preserving rewire whose existing tests stay green — because the tests were written against the *old* branching and never exercised the path where input-implied-kind and actual-resolution-path diverge.
- A call site that classifies a shared facet's result by re-examining the *arguments it passed in* (`if (refName !== undefined) → snapshot`) rather than a discriminator the facet *returns*.
- A non-null assertion (`result.sourceDir!`) on a field that's only populated on one of the facet's resolution paths — the smell that the caller knows more than the type does.

**Mitigation.**

- A shared resolution facet must **return the provenance of its result** (a discriminator: `'snapshot' | 'graph-node'`), and callers must classify off the returned discriminator, never off the input they supplied. Model it as a discriminated union so path-specific fields (`sourceDir`) are statically guaranteed present on the path that owns them — this also retires the non-null assertion.
- A consolidation/rewire dispatch that replaces branching logic needs a reviewer/intent pass *even when tests are green*: green proves nothing here, because the existing tests pass by construction (they predate the divergent branch). The review question is "does the new path preserve every distinction the old branches drew?" — which no pre-existing test asserts.
- **Canonical candidate** (generalises to any system): land in canonical via `drive-update-skills` if a second occurrence confirms the pattern.

**Reference incident.** 2026-05-30, project `migrate-to-rollback-plannable` (TML-2690). The round-2 consolidation rewired `plan-resolution.ts` onto the contract-space aggregate's new `contractAt(hash)` facet. The rewire classified the result as a "snapshot" whenever a ref name was supplied — but `contractAt` falls back to the graph node's destination contract (the snapshot store entry for its `to` hash) when a ref's snapshot is absent, so a snapshot-missing ref was mislabelled and its `sourceDir` lost. Tests stayed green (none straddled the snapshot-miss → bundle-fallback boundary). Caught by CodeRabbit on PR #635, not by the rewire dispatches' own verification; fixed by adding a `provenance` discriminator + `sourceDir` to `ContractAtResult` (discriminated union) and classifying off it.

### F15. Behavioural "reports-all / tolerates / refuses" AC verified by code-reading instead of a populated fixture

**Symptom.** An AC asserts a behaviour *over a populated input* — "`check` reports all violations at once", "`list` tolerates a hash-mismatched package", "apply refuses on a self-edge". The reviewer (or implementer) marks it satisfied by **reading** the code for the enabling property (e.g. "no first-failure bail across the command's own codes") rather than **running** the command against a fixture that actually carries every case the AC enumerates. A wiring gap the code-read can't see ships green.

**Detection signal.**

- An AC verdict cites a code-read ("confirmed no early return", "the loop covers all entries") for an AC whose subject is *runtime behaviour over data*.
- No fixture in the dispatch exercises the command against an input that *populates* all the cases the AC enumerates ("all" / "every" / "each").
- The behaviour depends on a wiring step (which integrity surface the command calls) that the code-read assumed but didn't trace end-to-end.

**Mitigation.**

- An AC of the form "X reports / tolerates / refuses all / every `<case>`" is satisfied **only** by running X against a fixture that carries every `<case>` at once and observing the full result — never by a structural code read. Add the populated-fixture run to the dispatch DoD for any behavioural-over-input AC.
- Sibling of **F13** (a regression test must fail under ¬P): F13 is about the *test fixture* discriminating; F15 is about the AC's *verification method* being empirical, not a read.

**Reference incident.** 2026-05-30, slice `tolerant-queryable-aggregate` (TML-2715), D3→D4. The D3 reviewer passed the AC "`migration check` reports all violations at once" by reading `check`'s own `PN-MIG-CHECK-*` path for no-first-failure-bail — but `check` was never wired to `checkIntegrity()`, so the *relocated* self-edge (`sameSourceAndTarget`) and orphan-space-dir checks were never re-acquired there. Invisible to code-reading; surfaced only when D4 ran a real all-three-problems fixture through `check` and got 1-of-3.

### F16. Self-acknowledged layering violation shipped through review

**Symptom.** Implementer writes a code comment that explicitly acknowledges an architectural concern about what they're doing ("this is a layering violation", "this breaks the abstraction", "we're branching on target here", "this should really live in the target package") and proceeds to ship the code anyway. Reviewer marks the diff SATISFIED on the brief's items and does not treat the comment as a finding. Operator catches at PR review.

**Detection signal.**

- A code comment in the diff that admits to a known anti-pattern by name (`layering violation`, `branch on target`, `leaky abstraction`, `bypasses the seam`, `we shouldn't do this but`, `temporary`, `TODO: this is wrong`).
- The structural change the comment apologises for is load-bearing for the dispatch's stated outcome (i.e. removing the violation would force a different shape, not just a different annotation).
- The brief's "Outcome" section names a mechanical goal (add a field; route call X through Y) that the violation is in service of.

**Mitigation.**

- An implementer comment that acknowledges a structural concern is itself a **HALT signal**. The implementer surfaces the concern in the dispatch report, does not ship. The orchestrator decides whether the shape is correct (re-confer, possibly re-decompose); if the shape is correct the comment is unnecessary, if the shape is wrong the comment is the symptom.
- Reviewers grep their diff for self-acknowledgment vocabulary as part of the review pass. Any hit is a must-fix finding regardless of the rest of the diff.
- Briefs that authorise "Option A: add field X to layer Y" must reference the architectural pattern the addition is consistent with (or admit it isn't). If the implementer needs to acknowledge a violation to comply, the brief picked the wrong option.

**Reference incident.** 2026-06-03, slice `sql-marker-ops-through-adapter` (TML-2753), D1. Implementer added `TableSource.schema?: string` to the generic SQL core (`packages/2-sql-family/4-lanes/relational-core/src/ast/types.ts`) with an inline comment explaining the addition was a Postgres-only concept living on a shared base. Both implementer and reviewer (subagent) shipped it green. Operator caught at PR #712 review with *"You even added a comment explaining the layering violation."* Brief root cause is F17 (Option A was authorised at orchestrator level because Slice 1 had `PostgresCreateTable.schema` — but Slice 1's shape was a *target-contributed subclass*, the parallel was wrong).

### F17. Dispatch brief frames the win as mechanics; implementer + reviewer ship wrong-shape work that satisfies it

**Symptom.** A dispatch closes SATISFIED through the full build loop (implementer green, reviewer SATISFIED, gates pass), but operator review catches an architectural mistake the brief never asked anyone to check for. The mistake is consistent with the brief's literal text — implementer and reviewer both did what the brief said. The brief named the *mechanic* of the change ("add field X", "consolidate two implementations into one home", "collapse to one primitive") rather than the *architectural property* the change must preserve ("the generic core stays target-agnostic", "the family layer doesn't know adapter implementation details", "every caller's contract still holds").

**Detection signal.**

- The brief's "Outcome" or "Goal" section reads as a mechanical instruction (verbs: *add*, *dedupe*, *collapse*, *move*, *route*) without a paired property statement (*"such that …"* / *"preserving …"* / *"with each adapter still owning …"*).
- The reviewer's verdict cites satisfaction against the brief's items but doesn't restate the architectural property at risk.
- The implementer files a comment in code acknowledging an architectural concern ("layering violation", "this is a leak", "we're branching on target here") and proceeds anyway because the brief said to.
- Operator surfaces the finding in PR review with phrasing like *"isn't this what the X abstraction is for?"* / *"why are we putting Y in the generic layer?"*.

**Mitigation.**

- Every dispatch brief's "Outcome" includes a *property statement* alongside the mechanical instruction: *"such that <invariant the change preserves>"*. If the property statement is hard to write, the dispatch is probably wrong-shaped — re-decompose.
- For consolidation dispatches specifically: frame the goal as the abstraction boundary the consolidation preserves (*"adapter owns each operation end-to-end; only pure helpers shared"*), not the "one home" outcome (which is the leaky-template-method trap — see F18).
- Reviewers must restate the architectural property in their verdict, not just check the brief's items. If the brief doesn't name a property to preserve, the reviewer surfaces *that* as a finding (brief-discipline failure) before triaging the diff.
- An implementer comment that acknowledges a layering concern in source is itself a HALT signal — the implementer surfaces, does not ship. (Mirrors F16 *Self-acknowledged layering violation*.)

**Reference incident.** 2026-06-03, slice `sql-marker-ops-through-adapter` (TML-2753), Dispatches D1 + D3 + D4. D1 brief said *"build query-AST DML nodes via the slice-1 contract-free constructors"* — the implementer halted (couldn't qualify schemas through generic `TableSource`), orchestrator authorised *"Option A: add `TableSource.schema?`"* as in-scope. Implementer shipped it with a code comment acknowledging the layering violation; reviewer SATISFIED. D3 brief framed the win as *"one read home + one parser"* — implementer built a template-method orchestrator in `family-sql/verify.ts` that took adapter SQL fragments through a `MarkerReadShape` interface (see F18). D4 brief enumerated specific verification items for the reviewer (column-set reduction, CAS semantics) — the upsert-collapse-vs-`sign()` contract collision (F19) was not on the list. Operator caught all three at PR review.

### F18. Inverted abstraction: shared orchestrator in family layer takes adapter implementation-detail fragments via an interface

**Symptom.** A shared layer (e.g. `family-sql`) carries a template-method orchestrator (probe → select → decode → parse → tag) parameterised by a *per-adapter* interface exposing SQL fragments, row decoders, and other dialect-specific implementation details. Each adapter "implements" the operation by populating that interface; the orchestration template lives upstream. The pattern is justified as "shared code / one home", and it does technically dedupe the orchestration — at the cost of inverting what the adapter is *for*.

**Detection signal.**

- A type named `<Operation>Shape` / `<Operation>Statements` / `<Operation>Spec` in a shared package, carrying string fields (`sql`, `decoder`, `tableName`) populated by the adapter.
- A function in a shared package that takes a "queryable" plus that shape and runs the operation; adapters' implementations of the operation reduce to `helper(queryable, this.<operation>Shape)`.
- The adapter's public method matches the shared SPI on the surface, but its body is a one-liner delegating to the shared orchestrator.
- The same operation on the **write** side (or on a sibling family — e.g. Mongo) is owned end-to-end by the adapter; only the read (or this one operation) leaks fragments upstream.

**Mitigation.**

- The adapter owns the whole operation end-to-end. The shared layer calls `adapter.<operation>(driver, args)` and gets back the result type the caller wants. Implementation details (statements, decoders, dialect-specific probes) live inside the adapter and never leave.
- The only piece worth sharing across adapters is *pure* — a parser, a row-shape schema, a result-type constructor. If you find yourself sharing orchestration, you're sharing the wrong thing.
- 10–20 lines of "duplicated" orchestration between two adapters is the right kind of duplication: it's the cost of giving each adapter end-to-end control, which is what the adapter pattern exists for.
- Symmetry check: if the *write* side of the same family owns its operations end-to-end, the *read* side must too. Cross-family symmetry (SQL ↔ Mongo) is also a check — if Mongo owns `readMarker` end-to-end and SQL routes through a shared orchestrator, the SQL side is wrong-shaped.

**Reference incident.** 2026-06-03, slice `sql-marker-ops-through-adapter` (TML-2753), D3. `readMarkerResult(queryable, shape)` lived in `packages/2-sql-family/9-family/src/core/verify.ts`; each adapter exported a `MarkerReadShape` (`tableProbe`, `selectRow`, optional `decodeRow`) of type `MarkerStatement` (`{sql, params}`). The write-side SPI in the same slice (D1/D2) correctly owned `initMarker`/`updateMarker`/`writeLedgerEntry` end-to-end in each adapter — the asymmetry was the giveaway. Brief-framing root cause is F17 (the D3 brief said *"one read home + one parser"*).

### F19. Single-primitive collapse changes semantics for some callers but not others

**Symptom.** A refactor collapses two distinct call-paths or operations into one primitive ("upsert" instead of separate "insert" + "update"; "merge" instead of separate "overwrite" + "accumulate"). The decision is correct for one caller's contract (the one whose use-case motivated the consolidation), but a *different* caller of the same primitive depends on the dropped semantics — and the consolidation silently changes that caller's behaviour. Tests pass because each caller's test exercises its own path; the contract collision shows up only under concurrent execution, edge cases, or production load.

**Detection signal.**

- A dispatch description says "collapse / consolidate X and Y into one" with a rationale that names only one of the call-sites.
- The collapsed primitive's docs name the *post-collapse* semantic (e.g. "INSERT … ON CONFLICT DO UPDATE — idempotent re-apply") without enumerating which callers' contracts it satisfies.
- One caller's tests pin "duplicate input produces idempotent result"; another caller (somewhere else in the tree) needs "duplicate input fails loudly" but its tests are sequential / don't exercise the collision.
- Concurrency / race-condition reasoning in the surviving caller's code (e.g. "after `readMarker()` returns null, write the marker") that depended on the dropped semantic to be sound.

**Mitigation.**

- When a dispatch collapses two operations into one primitive, the brief enumerates **every** call-site of either pre-collapse operation and the contract each call-site needs (idempotent / fail-loudly / CAS / etc.). The dispatch is only sized to "single primitive" when every contract is satisfied; otherwise the collapse stays partial (keep both operations; or add a deliberate variant — e.g. `initMarker` for upsert, `insertMarker` for insert-only).
- Reviewer verdicts on consolidation dispatches must include a "callers traced" item: list every caller, each caller's contract, and how the post-collapse primitive satisfies it. The bare "the new primitive works" verdict is insufficient.
- Reviewer DoR must include a generic *"trace each public-API change through all callers"* prompt alongside any dispatch-specific verification list (per the dor.md overlay item added by this retro). Specific lists narrow reviewer attention; the generic prompt re-widens it.

**Reference incident.** 2026-06-03, slice `sql-marker-ops-through-adapter` (TML-2753), D4. The slice spec decided "upsert collapses to `INSERT … ON CONFLICT (space) DO UPDATE`" based on the migration-runner's idempotent-re-apply contract. `sign()` also called `initMarker` after observing `readMarker() === null`, expecting init-once semantics — concurrent `sign()` invocations could each see "no marker" and the second would silently overwrite the first. CodeRabbit caught at PR review; fixed at `5da812ac0` by adding a separate `insertMarker` (insert-only, mirrors Mongo's existing primitive) and routing `sign()` to it while leaving migration-runner on upsert `initMarker`.

### F20. Orchestrator drifts into implementer mode on "small" fixes

**Symptom.** A small follow-up surfaces between dispatches (a low-severity review finding, a tiny ride-along cleanup, a "this is just a one-liner" tidy). The orchestrator, mid-stream and holding context, edits the production file directly instead of dispatching an implementer. The change may be correct and even pre-validated, but the orchestrator/implementer split has been collapsed — the orchestrator is now both author and arbiter of the change, eroding the separation that makes the review-with-fresh-eyes contract sound. Subsequent reviews of the combined diff have to disentangle which lines came from a dispatch (briefed, reviewable as a unit) and which came from in-stream orchestrator edits (no brief, no closed file list, no per-caller trace).

**Detection signal.**

- A review finding arrives mid-session (operator-flagged, reviewer-flagged, or self-surfaced) and the orchestrator's next move is `StrReplace` / `Delete` on production code rather than `Task` with an implementer brief.
- Self-justifications appear in orchestrator reasoning: *"it's just five lines"*, *"I've already verified it's dead code"*, *"dispatching would be wasteful"*, *"the implementer would do the same thing"*, *"I'm already in the file".*
- The branch's commit history shows a commit authored by the orchestrator's session (no implementer dispatch transcript precedes it) on production code, between two regularly-dispatched commits.
- A reviewer's per-caller trace, scope-discipline check, or "what brief authorised this?" question can't be answered for some lines in the combined diff.

**Mitigation.**

- The split is a **role constraint, not an efficiency tradeoff**: orchestrators dispatch and review; implementers edit production code; reviewers verdict. The orchestrator's "I could just do it" instinct is the failure mode, not the optimisation.
- Calibration docs, retro write-ups, planning files (`projects/<project>/...`), Drive trace events, and other process/orchestration surfaces are inside the orchestrator role and may be edited directly. Production source (`packages/`, `examples/`) and its test/doc neighbours are not.
- When a small fix surfaces and dispatching feels wasteful, the right shape is *still* a dispatch — write a tight closed-file-list brief (5 files; pure deletion; etc.), spawn `composer-2.5-fast`, and let the implementer ship the commit. The dispatch cost on a 5-line fix is small; the precedent of skipping it is not.
- If the orchestrator has already started editing in-place when this is caught, **revert the edits before re-dispatching**, not "commit what I have and dispatch next time". The sunk-cost trap is the on-ramp to repeating the violation; reverting and re-dispatching cements the role boundary in the session's behaviour.
- An operator interrupt of the form "YOU ARE AN ORCHESTRATOR" (or equivalent role-reminder) is a stop-the-line signal: revert any in-flight implementer edits, dispatch the work, and acknowledge the calibration miss explicitly. Do not finish the in-flight edit first.

**Reference incident.** 2026-06-03, slice `sql-marker-ops-through-adapter` (TML-2753), F03 close-the-residual. D6 R1 reviewer flagged F03 (residual `MarkerStatement` consumer in `sql-runtime/src/sql-marker.ts` — D6 brief had wrongly excluded the file from its closed list, F17 in miniature). Orchestrator started doing the deletion in-place (read the consumer, ran usage greps, `StrReplace`-d the import, deleted the function, removed the export, deleted the test, edited the README), validated with build/typecheck/grep. Operator interrupt: *"YOU ARE AN ORCHESTRATOR"*. Edits reverted; F03 dispatched as D7 to `composer-2.5-fast` with the brief the work should have had from the start (closed file list, pre-verified facts, composer constraints), shipped at `e3c4c4470`, reviewed and SATISFIED.

### F21. Implementer ships AST construction by hand wrapped in option-bag factories instead of building the fluent authoring surface the slice exists to deliver

**Symptom.** A slice exists to deliver an *authoring ergonomics* improvement (e.g. "migrate raw SQL to typed query AST commands"). The implementer satisfies the literal "uses the typed AST" check by constructing AST nodes directly at every leaf (`BinaryExpr.eq(ColumnRef.of(table, col), param(value, { codecId: TARGET_TEXT_CODEC_ID }))`) and wraps groups of these in option-bag factory functions (`update({ table, set, where, returning? })`), calling the result a "builder". The resulting code is *more verbose* and *less readable* than the raw SQL it replaced — the authoring intent is unmet even though the literal "AST is used" check passes. Reads, if not separately briefed, are often shipped as raw SQL strings via `driver.query('select … where x = $1', [v])` — the AST isn't even attempted.

**Detection signal.**

- Slice name or spec uses "builder", "fluent", "authoring", "ergonomics", "DSL", or "typed commands" — but the diff shows option-bag factory functions taking literal `Record<string, …>` arguments.
- Per-call-site density of atom-constructor expressions (`BinaryExpr.eq(...)`, `ColumnRef.of(table, col)`, `param(value, { codecId: ... })`, `AndExpr.of([...])`) — multiple per line, every line.
- Repetition: identical or near-identical column references, codec IDs, table aliases, parameter wrappers appear dozens of times because the surface doesn't *carry* that context; the call site re-states it every time.
- The "builder" wrappers don't compose with each other and don't chain — each one is a one-shot factory taking a literal options bag.
- Reads on the same code path use raw SQL strings via `driver.query(sql, params)` — the "use the AST" purpose was satisfied for writes and quietly dropped for reads.
- Reviewer or operator question "what does this save over writing the AST class chain directly?" has no answer.

**Mitigation.**

- Briefs for "build / use an authoring surface" dispatches must specify the **ergonomic properties** the surface delivers: typed table proxies, typed column proxies that carry codec, fluent chain depth ≥ 2, no per-call-site codec / alias / column-name threading, operations produce existing AST nodes (not new ones). The property statement (per F17) names *ergonomics*, not "uses the AST."
- Pattern-clone reference for fluent authoring surfaces must itself be a fluent surface in this codebase (e.g. `sql-builder`'s contract-bound `sql.<table>.update(...).where(...)` interface), **not** an atom-constructor surface (e.g. column / literal / function helpers like `col` / `lit` / `fn`). Atom constructors and fluent builders are *different shapes*; cloning the wrong precedent transfers the wrong ergonomics.
- Reviewer DoR item: when a dispatch's stated purpose is authoring ergonomics, the reviewer writes out a representative *call site* using the new surface and judges it readable as a human-author would. The "compiles + tests pass + uses the AST classes somewhere" check is necessary but not sufficient.
- Stop condition on the implementer: if the new "builder" requires the call site to thread codec IDs, table names, column names, or aliases at every leaf, the surface hasn't been built — the implementer is just wrapping AST construction in factory function syntax. HALT and surface.
- Tier check: dispatches whose success requires architectural taste over mechanical correctness (fluent surface design, abstraction shape, ergonomic judgement) belong in the `mid` tier (Sonnet-class) at minimum. The `cheap` tier (composer-2.5-fast) is calibrated for mechanical execution against a clear spec; assigning it a design-heavy dispatch defaults to the lowest-cost-to-satisfy interpretation, which on an ergonomics slice is the wrong-shape interpretation. See [`model-tier.md`](./model-tier.md).

**Reference incident.** 2026-06-03, slice `sql-marker-ops-through-adapter` (TML-2753), D1 + D6. Project name `migrate-marker-ledger-to-typed-query-ast-commands`; slice intent to migrate marker/ledger off raw SQL onto a typed authoring surface. The implementer (composer-2.5-fast) extended Slice 1's atom-constructor pattern (`col` / `lit` / `fn` / `createTable` — correct for DDL, which is one-shot and non-chainable) into DML by writing `insert(table, row)` / `update({...})` / `upsert({...})` factory functions that just reassemble the underlying `InsertAst.into(...).withRows([...]).withOnConflict(...)` chain already on the AST classes. Marker writes became 50-line option-bag literals with `param(value, { codecId: PG_TEXT_CODEC_ID })` repeated at every leaf and `BinaryExpr.eq(ColumnRef.of('marker', 'space'), …)` for every condition. D6's adapter-owned read flow didn't even attempt the AST — used raw SQL strings via `driver.query('select … from prisma_contract.marker where space = $1', [space])`. Operator review (PR #712): *"This code is unreadable crap. Why isn't it using the query builder we just created"* / *"WTF is this? Why isn't this using the query builder we just wrote?"* Brief defect (orchestrator's): the F17-mandated property statement framed D1's win as *"use the typed AST"* instead of *"deliver a fluent authoring surface analogous in spirit to `sql-builder`'s contract-bound `sql()` — typed table/column proxies that carry codecs, fluent chain, leaves don't re-state context"*. The wrong-pattern clone (DDL atoms → DML "builder") was unconstrained because the brief didn't name the ergonomic property. Resolution: corrective Slice 2-bis dispatches D8 → D9 → D10 replace the option-bag wrappers with a real contract-free fluent builder (D8), rewrite marker/ledger code against it including the read path (D9), and rename the misnamed `control-codec-registry` (D10). Implementer slot upgraded from `composer-2.5-fast` (cheap tier) to `claude-4.6-sonnet-high-thinking` (mid tier) for the design-heavy dispatches.

### F22. Reviewer runs `git stash` to debug a worktree-local red and pops an unrelated worktree's stash entry

**Symptom.** A reviewer (or implementer, but reviewers are the more common trip) hits a transient red in their worktree — typically a stale-`dist` typecheck failure, a flaky test, or "what's the merge-base look like for this same suite" — and reaches for `git stash` / `git stash pop` as a quick clean-tree manoeuvre to isolate the change under review from local noise. Because `git stash` is **repository-global, not worktree-scoped**, the stash list is shared across every worktree on the same checkout. `git stash pop` pops whatever sits at `stash@{0}` — including stashes pushed from a totally unrelated worktree by the human operator. The pop frequently succeeds silently (the unrelated stash applies textually without conflict), the reviewer reverts what they see in *their* tree, the human operator's stash entry is permanently gone from `git stash list`, and the only recovery is `git fsck --no-reflogs --unreachable | rg 'dangling commit'` in the affected worktree.

**Detection signal.**

- Reviewer wrap mentions `git stash` / `git stash pop` for tree-cleanliness or merge-base verification.
- After the reviewer's run, `git stash list` in *other* worktrees is missing entries the operator had pushed there.
- Files appearing untracked or modified in a worktree the reviewer is *not* working in, with no commit history.
- Recovery requires `git fsck --no-reflogs --unreachable` rather than `git stash apply stash@{N}`.

**Mitigation.**

- Reviewer DoR for any dispatch that involves verifying behaviour against a different ref ("is this failure pre-existing on `origin/main`?", "does this regression reproduce at the merge-base?"): use **`git worktree add ../tmp-<dispatch>-verify <ref>`** to create a sibling tree, run there, then `git worktree remove ../tmp-<dispatch>-verify`. Never `git stash` to swap working states.
- Reviewer briefs MUST include the rule: *"Do NOT run `git stash` / `git stash pop` in this worktree or any other. Stash is global to the repository."* Add to the boilerplate of every review brief that involves an integration / e2e gate. The rule is in `drive/calibration/failure-modes.md` § F22; briefs link there rather than restating the full rationale.
- If the reviewer has already popped a stash before this is caught: do not revert blindly. Capture the popped diff (`git diff` from a clean tree post-pop) and surface it to the operator with the message "I popped stash@{0} which appears to be unrelated to this worktree — diff attached, dangling-commit-recoverable via `git fsck --no-reflogs --unreachable` in <suspected-worktree>". Recovery is operator-led, not reviewer-led.
- The same holds for `git checkout` or `git switch` to another commit in a worktree another agent is using: the working tree is shared, so the implementer or orchestrator then builds and tests the wrong code. A reviewer that needs another commit uses `git worktree add`, or reads files with `git show <ref>:<path>`. (2026-10-20, raw-columns: a reviewer checked out another commit in the shared worktree during a review.)
- Implementer / orchestrator preflight: if you're about to dispatch a reviewer whose checks may include "verify against base", mention `git worktree add` as the prescribed mechanism in the brief. Do not assume the reviewer remembers F22.

**Reference incident.** 2026-06-03, slice `sql-marker-ops-through-adapter` (TML-2753), D8 R1 review. Reviewer (`claude-opus-4-7-thinking-high`) hit a stale-`dist` typecheck red post-`origin/main`-merge, ran `git stash` (no-op — tree was clean) then `git stash pop`, which popped `stash@{0}` from the unrelated `tml-2812-render-polish-and-ledger-tests` worktree (message: `d5-wip-2`). The pop applied cleanly because changes were textually conflict-free; reviewer reverted what they saw in the D8 tree (`git checkout --` + `rm -rf` on new untracked dirs), but the original `d5-wip-2` stash entry was permanently removed from the operator's `git stash list`. Recovery path: `git fsck --no-reflogs --unreachable | rg 'dangling commit'` in the `tml-2812-…` worktree. Subsequent reviewer (D9 R1) honored the new rule via `git worktree add ../tmp-d9-verify <merge-base>` for the pre-existing-flake verification; no incident.

### F23. Close-out doc authored from the project spec inherits pre-implementation API names

**Symptom.** A close-out ADR (or any doc authored at project close from `spec.md`) describes the shipped system using names lifted from the spec — but the spec predates implementation, and type / field / function / diagnostic names drifted via renames during the slices. The doc ships symbols, diagnostic codes, and code-example shapes that no longer exist in the merged code. By close-out the spec is the *oldest, least-accurate* naming source in the project.

**Detection signal.**

- Symbols, file paths, or diagnostic codes cited in the doc don't grep in `packages/`.
- Field names in the doc match `spec.md` but not the merged code (e.g. spec `defaultControl` vs shipped `defaultControlPolicy`).
- A code-example block uses a constructor / DSL shape that doesn't match the real signature.
- Relative links resolve from the wrong directory depth (doc moved deeper than the spec it was drawn from).

**Mitigation.**

- Doc-authoring briefs at close-out must say: **verify every API reference (type, function, field, diagnostic code, file path) against shipped source; treat the spec as *intent only*, never as the API surface.** Don't seed the brief with *predicted* names from the spec either — those carry the same drift.
- Require the dispatch to return a "verified-against-source" list (symbol → file where confirmed) and an explicit flag of any place shipped code diverged from the brief's expectation.
- Orchestrator review pass spot-checks every cited symbol / path with grep and resolves every relative link before merge. The `doc-review` skill, which the `doc-changes-get-two-independent-reviews` rule points to, has a fact checker check the changed text of a doc against the source: each name, example, command, number, link and statement of behaviour. Some changes get no fact checker: a typo, a mechanical edit across many files, and working files under `projects/`. For a small change the fact checker checks the changed part, and reports the rest of the file only where it contradicts that part. So the spot-check above still applies.
- Generalises to any Drive project that writes close-out docs from a spec; landed project-context here on first occurrence. If it recurs, promote to canonical (`drive-close-project` / `drive-pr-description` brief discipline) per the team's "after one or two repetitions" rule.

**Reference incident.** 2026-06-04, control-policy close-out ADR (ADR 224, TML-2831). First draft (drawn from `spec.md`) used `effectiveControl` (shipped `effectiveControlPolicy`), `defaultControl` (shipped `defaultControlPolicy`, renamed under TML-2800), and a predicted diagnostic `control_managed_in_external_space` (shipped `controlPolicySuppressedCall`); it also shipped a structurally-wrong `defineContract` TS example and a relative link off by one `../`. All caught in the orchestrator's source-verification review before merge. The implementer's brief *had* asked it to verify against source — which surfaced the divergences in its return — but the brief's own predicted names were themselves from the stale spec, so the verification was doing double duty.

### F24. Stale `dist` makes a red gate look like a broken base

**Symptom.** A dispatch (or babysitter) runs `pnpm typecheck` / `pnpm test` in a freshly-created or freshly-updated worktree and gets a wall of red — cross-package type errors (`X is not assignable`, `property Y does not exist`) or runtime failures that name a *consumed* package's API. The implementer concludes "the base is broken" or "pre-existing failure, not mine" and either gives up or ships around it. The errors are actually **stale `dist/*.d.mts` artefacts**: a dependency package's emitted types are out of date relative to its source after a base update / rebase, so consumers typecheck against the old surface.

**Detection signal.**

- Worktree was just created, rebased, or had its base updated (`git pull`, `WorktreeCreate`, a rebase-onto-main).
- The red errors are *cross-package* and reference a dependency's types/exports, not the file the dispatch is editing.
- An implementer's report contains "pre-existing on the base" / "broken base" for a cross-package type or API mismatch.

**Mitigation.**

- **Run `pnpm build` before trusting any red typecheck/test in a fresh or freshly-updated worktree.** Turbo is cached, so it's cheap; it refreshes every `dist/*.d.mts`. Re-run the gate after. CLAUDE.md's golden rule ("after changing exported types in a consumed package, run that package's build before validating downstream") generalises to "after any base movement, build first."
- Brief implementers and babysitters to build-then-gate, and to never report "broken base" for a cross-package mismatch until a post-build re-run still fails. A genuine base breakage survives `pnpm build`; stale dist does not.

**Reference incident.** 2026-06-10, runtime-target-layer (TML-2502, PR #792). Nearly tripped this three times: slice 1 reported 153 typecheck errors + 18 test failures (`SqlNamespace.entries` vs `.tables`) as "pre-existing/broken base"; a `pnpm build` cleared all of it (274 tests green). It recurred after the rebase onto main (an `enum-accessor` mismatch) and again when a review-fix subagent saw red — both stale dist, both green after build.

### F25. "Pre-existing failure" claim accepted without running the suspect file on pristine main

**Symptom.** After merging main into a feature branch (or any base movement), a gate run shows failures in files the branch didn't touch. The implementer (or merge-resolution agent) classifies them as "pre-existing / in-progress upstream work, not a regression" because the failing tests belong to someone else's feature — and the loop moves on with a real regression aboard. The classification rested on whose tests failed, not on whether they fail without the branch's changes.

**Detection signal.**

- The failing tests landed on main recently (they passed CI there — main's CI being green is itself evidence against "pre-existing").
- The branch carries changes to shared infrastructure the failing feature flows through (mergers, registries, shared walkers), even if no file overlaps.
- The report says "not a regression from the merge" without naming the command that proved it.

**Mitigation.**

- **Run the suspect file on pristine main before accepting any "already red" claim**: `git worktree add wip/main-check origin/main`, install + `pnpm turbo run build --filter=<pkg>...`, run the one file, `git worktree remove`. Minutes of cost; rules the question out completely.
- Heuristic: a test that passed CI on main and fails on the branch is a branch regression until proven otherwise — the burden of proof is on the "pre-existing" claim, never on the regression hypothesis.

**Reference incident.** 2026-06-11, uuid slice (PR #810). After merging main (TML-2882 enum2), 11/14 `interpreter.enum2.test.ts` tests failed; the merge agent called them "in-progress TML-2882 work, not a regression". Running the file on a pristine-main worktree showed 14/14 green — the branch's `mergeAuthoringNamespaces` shallow-copy fix was dropping prototype getters (`blockAttributes`) off enum2's class-instance descriptors. Fixed by narrowing the copy to plain-prototype objects.

### F26. Review comment point-fixed; the defect class re-ships in new places next round

**Symptom.** A reviewer flags an instance of a structural defect ("this is SQL-specific, it cannot live in the framework domain"). The response fixes exactly the flagged line/type, and the next review round finds the same class elsewhere in the same diff — including in the fix itself. Each round costs a full human review; the reviewer has become the layering linter.

**Detection signal.**

- A review reply that says "fixed" without naming the class or stating what was swept.
- The fix for a flagged instance introduces a sibling of the instance (e.g. a hook named after the banned vocabulary, placed one file over).
- A "pre-existing surface also has this" justification applied to surface the PR itself authored.
- The same reviewer comment text (or an ALL-CAPS escalation of it) appearing in two consecutive rounds.

**Mitigation.**

- Response protocol is class-first: name the class → sweep the entire PR diff for it (grep + reading, including fields added to pre-existing types) → fix every instance in one round → the reply states the sweep (searched what, fixed what, excluded what and why). See [`.agents/rules/fix-the-class-not-the-instance.mdc`](../../.agents/rules/fix-the-class-not-the-instance.mdc).
- Grandfathering never covers new surface: a type/field/hook the PR authored must be clean even when its pre-existing neighbors are not.
- Reviewer side: findings should name the class explicitly so the responder can sweep; review-pass briefs must not frame the design as settled (a comment invalidating a design decision invalidates every consequence of it — chase them).
- Mechanical backstop where the class is vocabulary-shaped: the vocabulary check in `pnpm lint:ratchets`, which compares against a committed threshold (PR #918).

**Reference incident.** 2026-07-02→06, native-postgres-enums (PR #906). Round 1: `CodecRef.nativeType` flagged ("SQL-specific, cannot live in the framework domain") — fixed by moving the cast to a codec hook placed on the *framework* `CodecDescriptor`. Round 2: the hook flagged ("NATIVETYPE CANNOT BE REFERENCED IN THE FRAMEWORK DOMAIN") — relocated, but a new framework type (`AuthoringEntityRefResolution`) kept `nativeType` + a `valueSetEnforcement` strategy string-enum under a grandfathering argument. Round 3: both flagged, plus derivation logic (`deriveValueSet`) in framework core. Three rounds, one class. Operator intervention produced the class-sweep rule, the vocabulary ratchet, and this entry.

### F27. Mid-merge branch checkout or hard reset silently discards MERGE_HEAD; the "merge" commits with one parent

**Symptom.** An agent resolving merge conflicts switches branches (`git checkout <branch>` / `git switch <branch>`) or runs `git reset --hard` mid-merge. Either aborts the in-progress merge state and drops `.git/MERGE_HEAD`. The agent then re-applies its conflict resolutions and commits; the result is an ordinary single-parent commit that *looks* like a merge — merge-shaped message, conflict-resolution diff — but records no second parent. History silently loses the merged branch; a later `git merge` of the same branch replays already-resolved conflicts. Pathspec checkouts (`git checkout <ref> -- <path>`, `git checkout --ours/--theirs -- <path>`) are the safe forms: they overwrite files but leave MERGE_HEAD in place.

**Detection signal.**

- `git cat-file -p <sha> | grep -c '^parent '` prints 1 (a true merge prints 2) under a "Merge …" subject.
- `git merge-base --is-ancestor <merged-branch> <result>` exits non-zero. Note the converse is weak: this check passes trivially when the merged ref was already an ancestor of the base, so it can only refute a merge claim, not confirm one — pair it with the parent count.
- The agent's report says "merged X into Y" without pasting verification output.

**Mitigation.**

- Acceptance criterion for any dispatched merge: the report must include the **printed output** of both checks — `git cat-file -p HEAD | grep -c '^parent '` (must print 2) and `git merge-base --is-ancestor <merged-ref> HEAD && echo ancestor-ok`. A claim without both printed checks is not a merge.
- Brief rule: never `git checkout <branch>` / `git switch <branch>` and never `git reset --hard` while a merge is in progress. During conflict resolution use the pathspec forms — `git checkout --ours/--theirs -- <path>`, `git checkout <ref> -- <path>` — or edit in place; those keep MERGE_HEAD.

**Reference incident.** 2026-08, public-npm-surface rename consolidation: a subagent's "merge" of the rename branch had one parent (a mid-merge state reset discarded MERGE_HEAD before the commit). Caught by the ancestor check before the branch was folded into the delivery PR; re-merged properly.

### F28. Test file written for a runner no suite invokes — coverage that never runs

**Symptom.** A test file imports a framework (e.g. vitest) but no configured suite executes it: the root vitest config only loads `packages/**` projects, and the node-test script list doesn't name it. CI is green, the file reads as coverage, and it rots — the code under test grows seams the stubs don't cover, and nobody notices because the assertions never execute.

**Detection signal.**

- `scripts/*.test.mjs` importing `vitest` (root vitest doesn't load `scripts/`): `grep -l "from 'vitest'" scripts/*.test.mjs`, then check each against the `test:scripts` list in `package.json`.
- A test file whose stubs reference an io-seam shape that the implementation has since outgrown.
- Converting or first-running such a file immediately fails on drifted stubs — that failure is the proof it never ran.

**Mitigation.**

- Script tests use `node:test` + `node:assert` and are added to the `test:scripts` list in the same commit that creates the file.
- When touching any script's test, confirm the file actually executes in `pnpm test:scripts` output (its describe blocks appear), not just that the suite is green.
- New-check protocol (plant a violation, watch it fail) applies to tests too: break one assertion once and watch the suite go red before trusting it.

**Reference incident.** 2026-08, public-npm-surface close-out: `validate-package-manifests.test.mjs` and `check-publish-deps.test.mjs` were vitest-based and ran in no suite. Conversion to `node:test` immediately exposed that `check-publish-deps.test.mjs`'s io stub predated two seam legs (`readPackedDeclarations`, `dependencyShipsOwnTypes`) — the tests had been broken, invisibly, since that seam grew.

### F29. Cancelled dispatch treated as cancelled scope

**Symptom.** The operator cancels a *dispatch* (an in-flight agent run, a slice attempt, a PR), and the orchestrator drops the *work it carried* from the delivery plan. The requirement silently disappears; the project reports done while a spec-level invariant is unmet.

**Detection signal.**

- A consolidation/delivery PR whose diff lacks a change the spec's DoD names, where that change last lived in a cancelled branch/dispatch.
- Any "the operator cancelled X" in a status narrative without a following sentence saying where X's scope went.

**Mitigation.**

- Cancelling a dispatch cancels the *attempt*, never the *scope*. On any cancellation, the orchestrator immediately re-homes the carried work: into another slice, a new dispatch, or an explicit operator question "is the requirement itself dropped?"
- DoD verification at delivery runs against the spec, not against the surviving branches.

**Reference incident.** 2026-08, public-npm-surface switchover: the operator cancelled the switchover-slice dispatch; the privatization flip it carried (64 manifests → `private: true`) was silently dropped from the consolidated delivery PR, which merged with every internal package still publishable. Caught by the operator post-merge; fixed in an emergency PR plus a two-direction publishability lint so the class cannot recur.

### F34. The in-loop reviewer passes SQL lowering by reading it; a review that runs the code finds injection and invalid SQL

**Symptom.** Every dispatch in a slice closes SATISFIED, and a separate review after PR-open finds defects that any execution would have shown: a string interpolated into SQL text with no runtime check, a query shape that the database rejects outright, a guard stricter than the database's own rule. The in-loop reviewer read the diff and the tests and reasoned that they were right. The second review typed a hostile value into the public API and looked at the rendered SQL, compiled the suspect query shape and ran it on PGlite, and read the database documentation for the rule the guard claimed to enforce.

**Detection signal.**

- The reviewer brief says the implementer's gate run is trusted and the reviewer's `pnpm` budget is zero, and the dispatch produces code that renders or rewrites SQL, builds a query plan from user input, or validates user input.
- The reviewer's round note says "would fail if removed" about a test without saying which input was tried.
- A renderer or builder takes a string from the public API and interpolates it (`toUpperCase()`, template literal) with the type system as the only check.
- A guard names a database rule ("DISTINCT ON requires ...") and the round note does not cite where that rule comes from.
- A new expression kind is accepted on a path (ORDER BY, WHERE, projection) and no test compiles it through every wrapper that path has (dedup wrappers, include remaps, aggregate inputs, cursor keysets).

**Mitigation.**

- A reviewer of code that renders SQL, lowers an AST, validates user input, or encodes and decodes stored values (a codec) has a non-zero execution budget by default. For a codec the brief names three codec probes the reviewer must run: (1) build the value the way the driver produces it, not the way the target's own import produces it (a class from `mongodb`'s CommonJS `bson` is not the class from the target's ESM `bson`, so `instanceof` silently never matches); (2) write a document with the raw driver that the codec must refuse, and read it back; (3) remove the fix and show which test goes red. For SQL, an AST or input validation, the brief names three SQL probes the reviewer must run, not read: (1) push a hostile value through every public entry point that reaches SQL text and show the rendered SQL rejects or escapes it; (2) compile the new construct through every wrapper on its path and run the result on PGlite or SQLite; (3) for any guard that cites a database rule, quote the rule from the database documentation and test both the allowed and the refused side.
- "Trust the implementer's gates" means the reviewer does not re-run typecheck, lint and the package suite. It never means the reviewer does not execute anything. Reading is for design judgment; correctness of lowering is empirical (sibling of F13 and F15).
- Run the two-pass local review (`drive-code-review`, architect and principal-engineer lenses, with execution allowed) before opening the PR, not after. Its findings then land as dispatches in the same build loop instead of a fix round on a public PR.

**Reference incident.** prisma/orm#30402 (2026-09-25, relation ordering in the SQL ORM client). Six dispatches and eight review rounds closed SATISFIED. The reviewer brief said the implementer's gates were green and the reviewer's `pnpm` budget was zero. A `drive-code-review` pass after PR-open, with execution allowed, found: `nulls: 'last, (SELECT 1/0)'` rendered as `NULLS LAST, (SELECT 1/0)` on both adapters, and the sql-builder's `direction` had lost its normalisation on the same path; `aggregate()` over `distinct()` rows with a relation order emitted `ORDER BY (SELECT ... WHERE ... = "posts"."user_id")` over a derived table that no longer had `user_id`, which PGlite rejected; and the `distinctOn` guard refused trailing expression orders that Postgres accepts and that worked before the PR. All three were fixed in a second round (`57e5c01b81`, `e9c626fede`, `459774dfd1`).

**Second incident.** prisma/orm#30439 (2026-09-28, Mongo `Json` and `Bson` codecs). The in-loop reviewer closed the slice SATISFIED by reading. A `drive-code-review` pass after PR-open, with execution allowed, ran the built codecs and found: both decoders threw a raw `TypeError` on a stored plain subdocument carrying a `_bsontype` key; `Bson` encode let through look-alike objects and values from another `bson` major that the driver then rejected without naming the field; the `Bson` JSON form turned bytes into `$numberInt` documents. The first fix round then introduced an `instanceof Code` check that never matched a `Code` the driver had read, because the target loads `bson`'s ESM build and `mongodb` loads the CommonJS build; only a test built from a CommonJS load of `bson` exposed it. Three fix rounds, 33 commits, before the PR could be queued.

### F42. A branch-only CI failure gets "fixed" by rescheduling CI instead of by finding the cause

**Symptom.** A test fails on a branch and not on `main`, in a package the branch does not touch. The orchestrator forms a hypothesis from the failure's shape (ports, timing, a shared daemon), changes the CI workflow to run suites in series, and the same test fails again with the change in place. The real cause turns out to be a race inside the test and a test that never exercised the behaviour it was named for, exposed by a timing shift on the branch; the subsystem already supported the isolation the orchestrator was trying to schedule around.

**Detection signal.**

- A proposed fix edits `.github/workflows/*` and no test or source file.
- The hypothesis has not been reproduced locally against `main` and the branch.
- The subsystem's design doc describes an isolation mechanism (per-registry daemons, per-checkout instances) that the proposal does not mention.

**Mitigation.**

- Reproduce before proposing: run the failing suite locally on `main` and on the branch, several times, alone and under the same parallel load CI applies.
- Read the subsystem's design doc for how isolation is meant to work before touching CI; the fix is almost always a test assumption or a missing isolation knob, never a schedule.
- A CI scheduling change (serialising or reordering steps) is not a fix for a flaky test. Propose one only after the reproduction shows no in-code fix exists, and then only with the operator's approval, because everyone pays for it on every run.
- Do not ship a failing hypothesis in a PR that is otherwise ready; revert it the moment the evidence contradicts it.

**Reference incident.** prisma/composer#328 and #331 (2026-10-01). Four CI runs failed on different port and timing tests in untouched packages. The orchestrator serialised the integration package in `ci.yml`; the emulator port-retry test failed again. The cause (prisma/composer#333): the test raced the daemon's "listening on" log line and, because `get-port` locks the ports it hands out, never forced the bind failure it claimed to test. The emulator daemons already took a `registryRoot` for parallel copies; the fix added the test's missing retry fixture and a `PRISMA_COMPOSER_EMULATORS_DIR` variable so a checkout or CI job can choose its registry. The CI change was reverted.
## Slice-shape scope traps

Patterns that have produced scope creep in the past — catch these at triage or slice-spec time, not at execution time.

- _"Add capability X to <one target>"_ that turns out to need contract-level work first. → Triage as project, not slice.
- _"Fix bug in operation Y"_ where Y is parametric over targets. → Watch for "fix on postgres" silently leaking to "fix on all targets" mid-implementation.
- _"Rename concept Z"_ → Almost always project (rename spans every layer + tests + fixtures + docs).
- _"Package X should not become a runtime consumer of Y"_ phrased as a blanket `package.json` statement ("absent entirely") rather than per-section constraints. → Conflates the actual non-goal ("no runtime declaration", i.e. constraints on `dependencies` + `peerDependencies`) with "no declaration of any kind" (which silently outlaws test imports). Express as `dependencies` + `peerDependencies` constraints; leave `devDependencies` to the implementer.

## QA coverage-gate gaps

QA's comparative advantage over CI in this repo is **judgement-class observation**: `pnpm test:packages` and `pnpm test:e2e` exercise structural shape and exit codes; they do not verify:

- **Error envelope copy quality** (`fix:` lines, suggested verbs, legibility, freshness, cross-reference correctness). `pnpm test:packages` asserts shape, not legibility. A script that says "the user pastes their broken schema; does the error message tell them what to fix?" is the only way to catch error-copy regressions.
- **CLI diagnostic flow.** `pnpm test:e2e` runs end-to-end but doesn't read the output the way a human would. Scripts that re-run a known-broken CLI flow and judge diagnostic clarity catch what e2e tests cannot.
- **Generated artefact shape** (the `contract.d.ts` consumers actually edit against). Fixtures check that the emitted shape matches the golden; manual QA should sometimes open the generated `.d.ts` and read it as a downstream type-author would.
- **Migration applicability across the demo's history.** Migrations apply forward in test fixtures, but a manual run that walks the demo through its migration history and confirms each step produces a usable database is uniquely valuable when a migration-system slice ships.
- **`--help` text legibility, freshness, cross-reference correctness.**
- **Multi-command developer journeys** (A then B then C as a real user would).
- **Output legibility** (table formatting; JSON envelope shape against `--json` consumers' expectations).
- **Negative-control gate behaviour** (whether a lint / strict throw actually fires on a planted violation; CI only checks today's clean tree).

Manual-QA scripts should preferentially target these gaps. Re-running the automated suite is **not** a QA scenario.

## Stop-conditions for `drive-build-workflow`

Per-repo stop conditions beyond the canonical ones:

- Any dispatch that would touch `packages/0-shared/contract/types/**` halts for operator review before merge (contract surface is downstream-visible).
- Any dispatch that would change the public surface of `packages/0-shared/exports/**` halts for `drive-discussion` (downstream extensions consume this surface).

### F20. Long-lived PR drifts under `main`: numbering, version dirs, and write-once artefacts move without the branch noticing

**Symptom.** A PR that stays open across other merges passes locally and fails only in CI's merge tree, or fails in ways no local command reproduces: an ADR number taken by `main` collides in the index; a version bump on `main` moves the required upgrade-instructions directory (`rc.8-to-rc.9` becomes `rc.9-to-rc.10`); `main` adds content-addressed migration snapshots that the branch's emitter would have written differently, so `fixtures:check` fails only in the merge.

**Detection signal.**

- CI `Fixtures` names files that do not exist on the branch.
- `check-upgrade-coverage` demands a transition directory the branch never created.
- Two ADR files or index rows share a number after fetching `origin/main`.

**Mitigation.**

- Merge `origin/main` into the branch before every review round and before declaring CI green, then re-run `fixtures:check`, `check:upgrade-coverage --mode pr --prev origin/main`, and `check:error-reference` on the merged tree.
- At merge time, re-derive every number or directory the branch chose from `main`: ADR numbers, upgrade transition directories, error-reference entries.

### F30. A syntax deletion lands before the committed generated artefact that still uses it is regenerated

**Symptom.** A slice removes a form from a language (an attribute, a function, a value syntax). A committed generated artefact elsewhere in the repository still uses the old form, and the check that rebuilds that artefact (`fixtures:check` builds every extension's contract space) goes red from the deletion dispatch until the regeneration dispatch, so no dispatch in between can report the gate green.

**Detection signal.**

- `fixtures:check` fails inside an extension package's `build:contract-space` with the slice's own new diagnostic.
- The slice plan declares the gate on the deletion dispatch and the regeneration on a later one.

**Mitigation.**

- At slice planning, grep every committed generated artefact (`packages/3-extensions/*/src/contract/contract.prisma`, parity fixtures, example contracts) for the form being deleted, and order the plan so regeneration lands in the same dispatch as the deletion or before it. When the regeneration needs a printer the slice has not built yet, declare `fixtures:check` as a gate of the regeneration dispatch only, and say so in the plan.
- Only the branch tip must be green; do not spend dispatches making intermediate commits pass a gate that a later dispatch owns.

**Reference incident.** remove-dbgenerated slice C (2026-09-22): dispatch 2 deleted `dbgenerated` from the registries, the Supabase `contract.prisma` still carried 15 uses, and `fixtures:check` stayed red until dispatch 4 regenerated it with the printer dispatch 3 built. The plan was amended mid-slice.

### F31. A stale `dist/` in a worktree makes a journey fail on behaviour the branch already has

**Symptom.** An integration journey fails locally with output that the source no longer produces (for example `contract infer` printing a form the printer stopped printing). The implementer reports it as a pre-existing failure on `main`, but CI on `main` is green.

**Detection signal.**

- The failing output matches an older version of a package under `packages/**/src`, not the current source.
- The journey runs the CLI, which resolves workspace packages through `dist/*.mjs`, not through source.
- `pnpm typecheck` or `fixtures:check` earlier in the session failed with a missing workspace package and was fixed by `pnpm install --frozen-lockfile`, which does not rebuild `dist`.

**Mitigation.**

- Before attributing a journey failure to `main`, run `pnpm --filter <package> build` for every package the journey's code path touched on the branch, or `pnpm build`, then re-run the one file.
- An implementer's claim "predates this dispatch" about a journey is verified by the reviewer with `git log -1 origin/main -- <file>` and by asking whether `dist` was rebuilt after the last source change.

**Reference incident.** remove-dbgenerated slice C dispatch 1 (2026-09-22): `infer-roundtrip-fidelity.prisma7-defaults` failed on a stale `family-sql` dist; the reviewer accepted the "red on main" claim in round 1 and corrected it in dispatch 3 after the implementer rebuilt the package.

### F32. A brief restates an operator ruling in its own words, and the restatement is stricter than the ruling

**Symptom.** An implementer builds work, or asks the operator a round of questions, on a premise the operator never held. The operator's answer to the first question is "this is wrong", and every question built on the premise has to be asked again.

**Detection signal.**

- The brief or design notes state a ruling as a rule ("init must be target-agnostic") without the operator's words, date, or context.
- Several open questions in the brief depend on that one rule.
- The rule forbids something the codebase already does in many places, and the brief treats those places as debt to remove.

**Mitigation.**

- Record a ruling as a quote, with speaker and date, and write the interpretation separately under it.
- In the first question round, restate the interpretation in one sentence and ask the operator to confirm it before asking any question that depends on it.

**Reference incident.** orm-init-prisma7-detection (2026-09-23): the ruling "Our init command cannot be target specific" was recorded as "init must be target-agnostic". The brief planned to stop choosing the target from the Prisma 7 schema's provider and asked whether to remove 17 existing target branches. Will's intent was narrower: init must not be coupled to one database, and choosing among known targets is fine.

### F33. A test double returns what the real dependency never returns, so the test covers a path production cannot reach

**Symptom.** A test passes, and the behaviour it names never happens for a user. The fake that drives the test answers with a value or outcome the real implementation cannot produce.

**Detection signal.**

- A fake implements an interface whose real implementation lives in another package (for example `PromptSurface` from `@prisma/cli-engine`).
- The fake's return values were chosen for the test's convenience, not read from the real implementation.
- A reviewer asks "can the real surface return this?" and nobody has checked.

**Mitigation.**

- When writing a fake for another package's surface, read the real implementation and make the fake return and throw exactly what it does. When the behaviour depends on the real surface's outcomes, drive it through that package's own test harness (for the CLI engine, `createTestCli` with scripted `answers`).
- The reviewer checks each fake's possible outcomes against the real implementation, not only the code under test.

**Reference incident.** prisma/orm#30291 (2026-09-24): a scripted prompt returned `false` from `consent`, and a test showed that a declined consent printed the command to remove packages init had installed. The engine's `consent` with a token never returns `false`: it returns `true` or throws `CLI.CONSENT_REQUIRED`, a token mismatch, or `CLI.PROMPT_CANCELLED`. Real users never saw the command. An independent review found it; the fix attached the command to whatever error follows the install.

### F36. Stacked PR fails upgrade coverage because the fragment lives on its base branch

**Symptom.** A stacked PR's local `pnpm check:upgrade-coverage --mode pr` passes, but CI's `Lint` job fails it with `[per-pr-declaration] ... requires a new declaration relative to --prev`.

**Root cause.** CI passes `--prev <PR base sha>`; for a stacked PR that is the previous slice's head, which already carries the earlier fragment. Fragments inherited from the base do not count, so the stacked PR needs its own declaration even for an additive change. Locally the default base is `origin/main`, where the inherited fragment masks the gap.

**Fix.** Run the check with `--prev $(git rev-parse <base-branch>)` in every dispatch gate on a stacked branch, and add a `changes: []` declaration for additive changes under `packages/3-extensions/**` or `examples/**`.

**Reference incident.** 2026-09-24, the Mongo defaults project's slice 5 PR (#30405, stacked on #30403): the facade widening `contract: string | ContractConfig` was additive, the slice 3 fragment sat on the base branch, and CI refused the PR until a `changes: []` extension declaration was added. Same project, slice 3 (#30403): CI `Lint` failed on biome `no-bare-cast` and `noBannedTypes` because the dispatch briefs never listed the always-run per-package `pnpm lint` from `dod.md`; the F14 rule was already on file, the orchestrator did not thread it into the briefs.

### F35. Code that parses database-reported text passes review by reading it; only a comparison with what the database returns finds wrong values

**Symptom.** A dispatch changes code that turns text the database reports back (column defaults, type names, introspection output) into typed values. Every round closes SATISFIED, unit tests and the end-to-end journey pass, and a later review that creates the real column and reads back its value finds the parser returns the wrong value for inputs it now accepts. The wrong value survives every existing check because each check compares the parser with itself: unit tests assert its output against hand-written expectations that share the author's assumption, and `db verify` runs the same parser on the live column and on the contract default, so a consistently wrong value verifies clean.

**Detection signal.**

- The dispatch changes a parser for text the database reports, and the reviewer's budget allows running the package suite but not creating a table and reading back what the database stores.
- The test fixtures spell the database's output by hand (for example `'{a,b}'::text[]`) instead of capturing what the database actually reports for that column.
- The end-to-end evidence is infer followed by `db verify`, or any other comparison where the same function produces both sides.
- The round note says the parser handles a new form without naming a value whose meaning depends on escaping, quoting or the type's delimiter.

**Mitigation.**

- A reviewer of code that parses database-reported text has a non-zero execution budget. The brief names three probes the reviewer must run, not read: (1) create the real column on PGlite and read back the exact text Postgres reports, instead of trusting the test fixture's spelling; (2) for every value the parser now accepts, compare the parsed value with what the database itself says about the same object: for a default, create the column, run `INSERT ... DEFAULT VALUES` and select the stored value; for a type name or other introspection output, query the catalog for that object (for example `format_type`, `pg_type`, `pg_attribute`) and compare with what the parser derived; (3) find each check that compares the code with itself (the same function on both sides of a comparison) and name the independent check that would fail on a wrong value.
- A self-consistent comparison such as `db verify` after infer is not evidence that a value is correct. It shows only that the parser agrees with itself.
- Sibling of F34: that entry covers SQL the code writes; this one covers text the database writes and the code reads.

**Reference incident.** prisma/orm#30436 (2026-09-28, brace-form Postgres array defaults infer as literal lists). `parseArrayLiteralBody` in `packages/3-targets/postgres/1-target/src/core/default-normalizer.ts` gained a reading rule per element type for unquoted elements. The Drive loop ran one implementer and one reviewer; two rounds closed SATISFIED after the reviewer read the diff and tests and ran the package suite. A `drive-code-review` pass after PR-open, with the principal-engineer reviewer allowed to run node scripts against the built dist and to create tables on PGlite, found three wrong-value defects: the SQL `''` escape was never undone on the array body, so a text element `a'b`, stored by Postgres as `'{a''b}'::text[]`, read back as `a''b`, infer printed it, `db verify` passed because both sides read the same wrong value, and a database created from the emitted contract would store the wrong string; `'{(3,4),(1,2)}'::box[]` was split on commas, because `box` is the one core type whose array delimiter is `;`; and `'{a\,b}'::text[]` read as two elements. Fixed in `3912519a86`, `d6bf888a37` and `8a89d6d3c7`.

### F37. Stacked PRs that ship in one release each write an upgrade entry relative to the previous slice, so the release guide describes states users never had

**Symptom.** A release's upgrade guide tells users to change something that did not exist in the previous release. A user of the previous tag reads "`Json` now refuses non-JSON values" for a type their version refused outright, or a variant-field entry that names scalar types added in the same release.

**Root cause.** Each stacked PR records a fragment against its own base branch, which is the previous slice, not the previous release. When every slice of a project ships in the same release, the guide concatenates the intermediate steps instead of describing the difference between the two released tags.

**Mitigation.**

- Each stacked PR still records its own pending declaration, because the per-PR upgrade coverage check requires one relative to the PR's base. Each entry names the release its "before" state comes from.
- When the release guide is assembled, entries whose "before" state is an earlier unreleased slice of the same release are merged into one entry that describes the change from the previous tag. The folding happens at release, never by leaving a PR's declaration out.
- At release, check every entry against `git diff <previous tag> <new tag>` and against a checkout of the previous tag: build a small project on the previous tag and follow the guide literally.

**Reference incident.** 2026-09-29, the rc.12 to rc.13 guides: manual QA on a real rc.12 project found `mongo-json-field-semantics` describing a change to Mongo `Json`, which rc.12 did not support, and `mongo-variant-field-codecs` naming `Int64`, `Decimal128`, `Binary` and Prisma 6 contracts, none of which rc.12 had.

### F38. Slice close treats a green review and green CI as manual QA, and the project reaches close-out with no QA run

**Symptom.** Close-out finds no `drive-qa-plan` script and no `drive-qa-run` report for any slice. Manual QA run at close-out against merged `main` then finds user-blocking bugs that every slice's review and CI passed.

**Root cause.** The slice-close walk marked the QA-side items as covered by the reviewer's verdict, which [`dod.md`](./dod.md#slice-close-ritual-added-2026-05-21-retro) already names as a known failure. Nothing stopped the next slice from starting.

**Mitigation.** A slice is not closed until its QA report exists. The orchestrator runs manual QA after each slice merges, against a build of `main`, as a real user following the docs and upgrade guide, before starting the next slice. Where the QA skills are not installed, the runner writes the script and reports by hand where [`drive/qa/README.md`](../qa/README.md) puts them: `projects/<x>/manual-qa.md` and `projects/<x>/manual-qa-reports/<YYYY-MM-DD>-<runner>.md` for a slice in a project, or the PR description for a slice with no project.

**Reference incident.** 2026-09-29, the Mongo defaults, codecs and Prisma 6 source project: six slices merged with no manual QA. The close-out QA found that Mongo `db update` could not confirm any destructive change, a `Double` field refused whole numbers, `include()` returned related documents undecoded, a `Bson` filter on an `ObjectId` matched nothing, and `orm init` sent Prisma 6 Mongo users down the Prisma 7 path. Twelve bugs and about thirty points of friction were fixed in follow-up PRs before the project closed.

### F39. A rebase squashes or rewrites history the operator has already reviewed, so they can no longer see what changed since their last review

**Symptom.** The operator asks "what changed since I last looked?" and the answer is a single squashed commit, or force-pushed SHAs that no longer contain the reviewed states.

**Root cause.** Squashing was chosen to avoid replaying conflicts commit by commit, without asking. The operator reviews by commit range, so the squash removed the boundary between reviewed and unreviewed work.

**Mitigation.**

- Never squash, amend or reorder commits on a branch the operator has reviewed without asking first. Review fixes go in as new commits on top.
- A requested rebase replays the commits as they are (`git rebase origin/main`, or `git rebase --onto origin/main <old-base>` after a squash-merged parent). Keep a backup branch before force-pushing.
- If a commit-by-commit replay looks too costly, ask; do not substitute a squash.

**Reference incident.** 2026-10-01, lsp-go-to-definition slice 1 (#30563): a rebase onto a Mongo binder change squashed 35 commits into one; later rounds were amended into it. The intermediate states were recovered from push SHAs as a four-commit series, but the rebase step itself could only be shown as a range-diff.

### F40. Test filters after `--` are dropped, so a "targeted" run executes the whole suite

**Symptom.** A dispatch meant to run three integration files runs for 30+ minutes, sometimes twice in parallel, and reports failures in files it never touched.

**Mitigation.** Pass file paths directly: `pnpm test <file>`, `pnpm --filter <pkg> test <file>`. Never `pnpm test -- <file>`. Briefs that ask for targeted runs say so explicitly; the orchestrator checks running processes when a targeted run takes more than a few minutes.

**Reference incident.** 2026-09-30 and 2026-10-01, lsp-go-to-definition: three separate runs of `vitest run -- test/...` executed the full integration suite; one stalled a dispatch for 40 minutes, another ran it twice concurrently.

### F41. An implementer fans a mechanical migration out to parallel helpers without a decided shape, and each helper writes its own copy

**Symptom.** A dispatch that changes a widely called API comes back green but adds thousands of lines: each of ~30 call sites hand-assembles the same setup. A follow-up round consolidates it.

**Root cause.** The brief named the call sites to migrate but not the single helper they should go through, and the implementer split the work across parallel sub-agents, each of which made its own choice.

**Mitigation.** When a dispatch changes an API with many callers, the brief names the helper or entry point the callers move onto, or makes deciding it the first step. The implementer applies the decided shape itself or hands helpers a reference implementation to copy exactly. Sizing pattern: "mechanical fan-out + design judgment in one dispatch".

**Reference incident.** 2026-09-30, lsp-go-to-definition slice 1 dispatch 4: four parallel helpers migrated ~33 test files to build a binder; the diff grew by ~2,500 lines and a second round introduced one shared function.

### F43. A change to a dependency in another package or repository is specified from the dependency's side, and the consumer finds the gaps only when it integrates

**Symptom.** A slice needs a new API in a shared package or another repository. The dependency gets its own spec, implementer and reviewer, passes review, and then the consumer's first dispatch halts: the API cannot do something the consumer needs. Each halt sends the dependency back for another round.

**Root cause.** The dependency's spec described the API in the dependency's own terms. Nobody wrote the code the consumer would call, so nothing checked that the consumer could read what it needed, or that every value the consumer passes is accepted. The dependency's reviewer checked the dependency against its own spec.

**Detection signal.** The dependency spec has API signatures but no consumer code. The consumer slice's plan says "dispatch N adopts the new API" with no sketch of the calls.

**Mitigation.**

- The dependency spec contains the consumer's call sites as code: every call the consumer slice will write, including how the consumer reads results and the full range of values it passes (for example, names that contain the separator the API parses).
- The dependency's reviewer checks each consumer call against the dependency before it ships, and the consumer's orchestrator reads the dependency's public surface before writing the consumer's briefs.

**Reference incident.** 2026-10-07, migration statements slice 2 and prisma/prisma-cli#337 (statement prompts in the CLI engine). Three reworks after review: verbs registered for the whole command family collided with the ORM's own `--rename` flag and put ORM verbs on every command (the operator caught it); the engine kept statement values private, so the ORM could not read its `--rename` values (consumer dispatch 3 halted); and the engine refused `:` in a question's subject, which a storage name can contain (same halt).

### F44. A change in what a command does passes PR CI and fails in the merge queue, in integration tests the slice never touched

**Symptom.** A slice changes how a command behaves (a new refusal, a new required flag). Its own journeys pass, PR CI passes, and the merge queue ejects the PR: older integration tests that run the same command now fail.

**Root cause.** PR CI skips integration tests on purpose, because they are slow and costly; only the merge queue runs them. The dispatch gate ran "the touched integration files", but a behaviour change breaks every test that runs the command, touched or not.

**Mitigation.** When a slice changes what a command does, the gate before queueing includes every integration and e2e test file that runs that command, and runs those files locally (`pnpm test <file>`). Most journeys do not name the command: they call a helper in `test/integration/test/utils/journey-test-helpers.ts` (for example `planMigrationAndSelfEmit` runs `migration plan`). So find the helpers that run the command first, then grep `test/integration` and `test/e2e` for the command name and for each of those helpers. Never run the full suites locally.

**Reference incident.** 2026-10-08, prisma/orm#30648 (refuse data loss without `--delete`): ejected from the merge queue by `migration-apply-edge-cases` and `rollback-cycle`, which planned column drops with no `--delete`.

### F45. A safety check is moved to a new mechanism, and one path that fed the old check does not feed the new one

**Symptom.** A check that guards every operation (consent, a policy, a refusal) is reimplemented on a new data source. Review finds that one way operations reach the runner never fills the new source, so those operations would run unchecked.

**Root cause.** The spec and brief named the new mechanism but not the list of paths the old check covered. The implementer covered the paths it knew.

**Mitigation.** A brief that replaces a check lists every path that feeds the old check, with file references, and the done conditions name a test per path. A path that no shipped fixture exercises gets a test built for it; "no shipped extension has one" is not a reason to skip the probe.

**Reference incident.** 2026-10-07, migration statements slice 2 dispatch 2: the old `db update` consent counted the destructive operations of every contract space; the new questions came from the planner's `dataLoss`, which spaces that apply recorded migrations always left empty. The reviewer found it (D2-1, high); without the fix an extension's destructive migration would have run without consent. The executed probe for that path was still never run end to end.

### F46. Advice that a refusal or error prints is checked by reading it, and following it loses data or does not work

**Symptom.** A command refuses and prints what to do next. Tests assert the text is present. A user who follows it literally drops the table, moves half the documents, changes the wrong database, or types a flag the next command rejects.

**Root cause.** Advice is product behaviour, but reviewers and tests treat it as copy. Nobody runs the steps it gives.

**Mitigation.** Every printed next step (error advice, refusal flags, dry-run suggestions, recovery steps) is followed literally in an executed probe or a manual QA scenario, on each database the command supports, and the end state is checked: rows and documents kept, the right database changed, the suggested command accepted. The manual QA script lists each advice text as its own scenario.

**Reference incidents.** Migration statements slice 1 (2026-10-06 and 07): the first `@@map` refusal advice dropped the table when followed; the MongoDB field-rename advice left documents half moved (QA F3). Slice 2 (2026-10-08): the dry run printed flags the apply rejected; the no-snapshot recovery steps omitted `--db` and could change the wrong database; the MongoDB refusal offered only `--delete` to a user who had renamed a model (QA F1). All were found by executed review probes or manual QA, none by the in-loop review.

### F47. A stack of PRs outlives its base's squash merge, and the last PR cannot pass the DCO check

**Symptom.** A slice PR built on another slice's branch reaches review with hundreds of commits. After the base PR merges, `main` holds the base as one squash commit, so merging `main` into the next slice conflicts in every file the base touched. Once the PR carries more than 250 commits, the DCO app cannot read the full commit list and fails without checking any sign-off ("The DCO check could not be evaluated because the complete pull request commit list could not be retrieved").

**Root cause.** Each stacked branch merges its base's branch history, and every review round and `main` merge adds commits. The squash merge of the base hides that shared history from git, and the DCO app reads at most 250 commits through the REST API.

**Mitigation.** Build each slice from `main` after the previous slice merges, not on the previous slice's branch. When a stacked PR must catch up with a squash-merged base, merge the base branch's final commit first (shared history, few conflicts), then `main`. For each file that still conflicts with `main`, check whether `main` changed it after the base's squash merge (`git diff <base's final commit> <main> -- <file>`). If not, the stacked branch's side is right, because it already holds the base's final version; resolve by hand only the files `main` changed since. (Added 2026-11, convenience types on other targets: 43 conflicts after a squash merge, only one of which `main` had changed.) If a PR passes 250 commits anyway, ask the operator before reducing it: the fix is a rebase onto `main` as one commit and a force-push, which only the operator can authorize.

**Reference incident.** 2026-10-08 and 09, SQL expression literals slice 3 (prisma/orm#30558): stacked on 2b, it conflicted in 154 files after 2b's squash merge and reached 300 commits. DCO failed on every push until the operator had the branch rebased onto `main` as one commit.

### F48. A new committed contract fixture passes PR CI and fails the planner golden test in the merge queue

**Symptom.** A slice adds or changes a committed `contract.json` (a parity fixture, a journey fixture). PR CI passes; the merge queue ejects the PR with `test/planner-golden/planner-ddl-golden.test.ts`: `expected [ …(353) ] to deeply equal [ …(354) ]` or `The planner output for <fixture> does not match manifest.json`.

**Root cause.** The planner golden test records the DDL the planner writes for every committed contract, keyed in `test/integration/test/planner-golden/manifest.json`. It is an integration test, so only the merge queue runs it.

**Mitigation.** A slice that adds or changes a committed contract fixture runs `PLANNER_GOLDEN_WRITE=1 pnpm --filter integration-tests test test/planner-golden` before queueing, reads the recorded DDL for the changed fixture (written in full to `wip/planner-golden/`), and commits every file the write changed under `test/integration/test/planner-golden/`: always `manifest.json`, and the fixture recordings in `fixtures/<target>/planned.golden.json` when the planner's output for those two fixture contracts changed.

**Reference incident.** 2026-10-09, SQL expression literals slice 3 (prisma/orm#30558): review round 3 extended the PSL/TypeScript parity fixture, and the first queue run failed on its missing golden entry.

**Retired 2026-10-19.** The data types completion project deleted the planner golden test and its `manifest.json`. Journeys now check that `db verify` is clean after a planned migration and names a column whose type changes, so a new contract fixture needs no recording. The two `planned.golden.json` files stay as fixtures that upgrade-instruction tests read; nothing rewrites them.

### F49. Guards, helpers and tests are written for inputs the public API cannot produce, then removed

**Symptom.** A slice adds checks, helpers, tests and doc caveats for inputs that only hand-built internal state or a hand-edited contract can produce. The operator has each one removed, and the pattern repeats in the next round.

**Root cause.** Two sources ask for them. Dispatch briefs and review prompts say "make sure X cannot happen" or "does anything still …" about a case no supported call reaches. Reviewers file "add a test" or "add a check" for such a case, and the orchestrator accepts the finding.

**Detection signal.**

- A new test builds collection state, a scope or a contract by hand to reach the branch it covers.
- A finding or brief item names an input without naming the public call that produces it.

**Mitigation.**

- Before a brief or a review asks for a guard, name the supported call path that reaches it. If there is none, the guard, its test and its doc caveat are not written.
- The slice plan's standing rules and the reviewer prompt both say so in those words, at the top.
- The orchestrator applies the same test to each review finding before accepting it.

**Reference incident.** Cross-namespace inheritance, table-scope slice (prisma/orm#30646, 2026-10): four additions were written and then removed at the operator's direction: a check that `merge()` rejects a scope the package did not create; a planner helper that checked derived-table aliases against every `combine` branch scope; a rename pass for hand-built `where()` expressions in an aliased child; and a rejection of an include refinement that returns a collection it was not handed. The third slice (prisma/orm#30696) put the rule in the plan's standing rules and in the reviewer prompt, and the pattern did not recur.

### F50. Rules are moved into one place, and an invariant that a derived artefact relies on was never a rule

**Symptom.** A refactor gathers every existing check into one builder and proves each source applies them the same way. Review then finds inputs that build without error and produce a broken artefact, because the artefact assumes something no check ever enforced. The defect is usually on `main` too.

**Root cause.** The spec inventoried the rules that existed. It did not list the artefacts the builder derives (a collection validator, an index set, a storage hash) and the input shapes each one assumes. So the parity suite proved the sources agree, not that what they agree on is valid.

**Detection signal.**

- An artefact is derived from part of the input, such as a MongoDB collection validator written from the base model while variants share the collection.
- A review finding says "this builds, but the database refuses it at run time".

**Mitigation.**

- When a spec moves rules into one place, it also lists each derived artefact and the assumptions it makes about the input, and names the rule or test that enforces each assumption.
- The parity suite gets a case per assumption, accepted and refused, not only a case per existing rule.

**Reference incident.** One MongoDB definition and builder (prisma/orm#30846, 2026-10): the principal-engineer review found, in two rounds, that a variant field could be stored under a name its base used, and that a variant could restate a base field with another type or stored name. Both built, and MongoDB then refused the variant's documents, because the validator is written from the base. Both were on `main` before the refactor.

### F51. A merge of `main` that resolves a large overlapping change goes to review as if it were not new work

**Symptom.** A branch that review has already passed merges `main`, and `main` has a change that rewrote the same code. The merge resolves dozens of conflicts with design choices of its own, such as which side's concept survives. The branch is then handed to the operator for review with no review round on the merge, and the next round finds many defects in it.

**Root cause.** The slice DoD treats review as done once a round has passed, and a merge of `main` reads as routine upkeep. A conflict resolution that keeps one side's concept, rewrites the other side's new code to new names, or edits docs both sides changed is implementation work, and nothing in the DoD asks for it to be reviewed.

**Detection signal.**

- The merge commit touches more than a handful of conflicted files, or `git diff <main commit> <merge commit>` shows the branch editing code `main` just added.
- The resolver's report contains decisions ("kept X only for Y", "moved Z into W").

**Mitigation.** After a merge of `main` like this, run a review round on what the branch adds on top of `main` (`git diff <main commit> <merge commit>`) before asking the operator to review, and fix its findings first.

**Reference incident.** Convenience date and time types (prisma/orm#30847, 2026-10): the merge of the field-presets removal resolved 42 conflicted files and kept the `option` argument kind for type choices only. The operator had to ask whether it had been reviewed; the round that followed found twelve defects, including refusal messages that did not parse and upgrade text written into a released guide.

### F52. A release bump archives pending upgrade instructions, and the branch's later edits land in the released copy

**Symptom.** A branch edits a pending upgrade instruction that another change created. A release then moves the pending instructions into `upgrade-instructions/releases/<from>-to-<to>/sources/`. Merging `main` carries the branch's edits into the released sources, which now describe a later release and disagree with the assembled guide that shipped.

**Root cause.** Git follows the rename, so the branch's edit applies cleanly to the moved file. Nothing checks that released sources stay as they shipped.

**Detection signal.** After merging a release bump, `git diff <release commit> HEAD -- upgrade-instructions/releases/` is not empty.

**Mitigation.** After merging a release bump, run that diff. Restore any released file the branch changed (`git checkout <release commit> -- <path>`) and put the branch's guidance in its own pending instruction, with a sentence for readers who followed the released guide.

**Reference incident.** Convenience date and time types (prisma/orm#30847, 2026-10): the 8.0.0-rc.21 bump archived `remove-field-presets` and `prisma7-now-default-on-create` while the branch was rewriting them; the code review found the released sources describing rc.22 behaviour.

### F53. A name changes meaning, and a hand-written source that `fixtures:check` does not emit keeps the old meaning

**Symptom.** A change gives an existing type name a new meaning (here `DateTime`, from a Temporal value to a JavaScript `Date`) and rewrites every emitted fixture so no contract changes. `pnpm fixtures:check` passes. The merge queue then fails a test whose own PSL or TypeScript source is written inside a test fixture directory and emitted only by that test.

**Root cause.** The rewrite was driven by the emitted fixtures `fixtures:check` knows about. Sources that a test emits at run time are not in that list, and PR CI skips the integration tests that read them.

**Detection signal.** `git grep -n "<Name>" -- 'test/**/*.psl' 'test/**/*.prisma' 'test/**/*.ts' 'examples/**/*.prisma' 'examples/**/*.ts'` lists files the branch did not change.

**Mitigation.** When a name changes meaning, grep every PSL and TypeScript source under `test/` and `examples/` for the name, rewrite each one that relied on the old meaning, and run the integration file that emits it before enabling auto-merge.

**Reference incident.** Convenience date and time types (prisma/orm#30847, 2026-10): `cli.emit-command.test.ts` emits `fixtures/emit-command/schema.parity.psl`, which still wrote bare `DateTime` beside a TypeScript side written with the Temporal type; the queue dropped the PR on the hash mismatch.

### F54. Auto-merge is on and the PR never enters the merge queue

**Symptom.** An approved PR with auto-merge on sits for hours or days. `mergeQueueEntry` stays empty and nothing reports a failure.

**Root cause.** Two states hold a PR out of the queue without failing anything. (1) A commit pushed while the PR is in the queue starts no PR CI; after the queue drops the PR, its head has no required checks, so `mergeStateStatus` is `BLOCKED` and auto-merge waits for checks that never start. (2) `main` moves and the PR conflicts (`mergeStateStatus: DIRTY`). A watch that waits only for "queued", "merged" or "failed" stays silent in both.

**Detection signal.** `gh pr view <n> --json mergeStateStatus,statusCheckRollup` shows `BLOCKED` with no pending checks and no `CI (PR)` run on the head, or shows `DIRTY`.

**Mitigation.** After turning auto-merge on, confirm within minutes that the head's `CI (PR)` run exists and is running, and later that `mergeQueueEntry` is set. A watch on an approved PR ends on `DIRTY`, `CONFLICTING`, and `BLOCKED` with no pending checks, as well as on queued, merged and failed. If the PR is `DIRTY`, merge `main` and resolve the conflict first: GitHub runs no PR workflows while a conflict exists. Push an empty signed commit only if the head still has no PR CI run after that. Do not push to a PR while it is queued; wait for it to merge or leave the queue.

**Reference incident.** Convenience types on other targets, 2026-11: prisma/orm#30959 sat four days at `BLOCKED` after a fix pushed while queued, holding back the fix for a test that broke `main`; prisma/orm#30989 sat a day at `DIRTY` while a watch looked only for queued, merged or failed.

### F55. A test reads every entry of a file other PRs change, and breaks `main` when one adds an entry of a kind it does not handle

**Symptom.** After an unrelated PR or a release merges, a test in a folder your branch never touched fails in the merge queue for every PR, on `main` itself. Here: `Change temporal-polyfill-is-a-peer-dependency-of-mysql has no detection pattern`.

**Root cause.** A test iterated every change in the compiled release upgrade guide and assumed each one used regular-expression detection (`matches`). The guide is written by many PRs and by the release; a MySQL change that detects with `contains` reached it only when the release compiled the pending notes. PR CI skips integration tests, so neither PR saw it.

**Mitigation.** A test that reads every entry of a shared or generated file filters to the entries it is about, by the property it needs, instead of assuming every entry has it. When writing an entry of a new kind into such a file, grep the tests that read the whole file.

**Reference incident.** Convenience types on other targets, 2026-11-06: the 8.0.0-rc.23 release compiled the guides, and `mongo-checks-required-extensions/detection.test.ts` failed on `main` for four days until prisma/orm#30959 filtered to changes with `matches`.

### F56. A review finding removes a public type that the sibling family keeps, and the two families' interfaces drift apart

**Symptom.** A system-design review calls a type an unneeded name and asks for its removal. The fix deletes it. Later someone asks whether the family's interface matches its sibling's, and it does not: the sibling's clients extend a type of the same role.

**Root cause.** The reviewer judged the type inside one family. The repo copies the Postgres facade pattern on every family, so a public type that looks redundant in one family can be the counterpart of a type the other family's clients extend. Neither the review brief nor the fix compared the two.

**Detection signal.** A finding or a fix deletes, renames or changes the meaning of an exported type in one family. `grep -rn "<TypeNameWithoutFamilyPrefix>" packages/2-sql-family packages/2-mongo-family packages/3-targets/postgres packages/3-targets/mongo --include='*.ts'` finds a type of the same role in the sibling, whichever family the change is in.

**Mitigation.** Before accepting such a finding, find the sibling family's counterpart and what uses it. If the sibling's clients or runtime use the counterpart, keep the type and give it the sibling's role. Put the comparison in the review brief when the slice adds or changes a facade interface.

**Reference incident.** MongoDB `prepare()`, 2026-11: the system-design review of prisma/orm#31054 asked to delete `MongoPrepareMember`, and the fix did. SQL clients extend `PrepareMember<TContract>`. The operator's question "is our API consistent with the SQL runtime's?" found the gap, and the type was restored in the client package before merge.

### F57. A row in a project's register of open findings is marked "decided by a test" and no slice owns it

**Symptom.** At close-out, a row of the project's list of findings reads "decided by test" or "to be checked on a live server". No slice ran that test. Running it shows a user-facing call that fails.

**Root cause.** The row was written when the finding was noticed, as a question for later. The plan's slices were cut from the spec, not from the register, so the question had no owner. Each slice's review looked at its own diff and never at the register.

**Detection signal.** `grep -n -i "decided by\|to be checked\|to confirm\|open:" projects/<project>/<register>.md` returns a row whose state names no pull request, no commit and no issue.

**Mitigation.** When a row is added to a project's register with a question in it, add the test that answers it to a named slice's plan in the same edit. At each slice's close, read the register and answer every open question that slice's code can answer.

**Reference incident.** MySQL proof of concept, 2026-11: the coupling register's row on an `UPDATE` or `DELETE` whose filter reads the written table said "decided by test". Nobody ran it until close-out, where it showed that MySQL refuses every bulk write on a variant stored in its own table and every write filtered through a relation from a model to itself. The fix in the ORM client is a separate issue; MySQL refuses these writes with an error that says what to do.

### F58. A rewrite that makes a write statement run passes every single-connection test and deadlocks under concurrent writes

**Symptom.** A renderer rewrites a write so the database accepts it, for example by wrapping a table in a derived table. Golden SQL tests and live tests pass. Sixteen concurrent single-row writes through the ORM on a table of ten thousand rows fail with a deadlock on every run.

**Root cause.** The rewrite changed what the statement locks: MySQL copies a derived table and takes shared locks on every row it copies. Every test ran one statement on one connection, where locks never conflict.

**Mitigation.** When a dispatch changes the form of a write statement (adds a subquery, a derived table, a join or a lock clause), the reviewer brief grants an execution budget and names a concurrency probe: many concurrent single-row writes through the ORM, on a table large enough that the plan matters, at the isolation level the ORM really uses for that call, on each database the change reaches. Read how the ORM opens transactions for the call before choosing the level.

**Reference incident.** MySQL proof of concept, 2026-11: a derived-table rewrite for writes that read their own table was built, passed its tests, and was withdrawn after a principal-engineer review ran the probe. It deadlocked for `DELETE` at READ COMMITTED too.

### F59. A user-facing message describes the problem through our function names or internals

**Symptom.** An error reads "this defineConfig is for target "mysql"", "its defineContract came from another target's contract-builder entry", or "MySQL lowering: a parameter carries codecId …". The user has a config file and a contract file; they have no "defineConfig" and have never heard of lowering.

**Root cause.** The message was written from inside the code that raises it, using the names in scope there. Reviews checked that the message was true and tested, not whether a user could act on it. Six review rounds and an automated reviewer passed the first example; the operator caught it after approving.

**Detection signal.** In the diff's user-facing strings (`summary`, `why`, `fix`, diagnostics, and docs that quote them): a function name used as a noun the user owns ("this X", "its X", "the X of"), or an internal noun (lowering, adapter, component, provider, registry, descriptor, an internal id such as `__unspecified__`).

**Mitigation.** Every implementer and reviewer brief for a dispatch that adds or changes a user-facing message says: read each message as a user who has never seen our source; it must say what the user has, what is wrong with it, and what to change. Naming an API inside an instruction ("Import defineContract from X") is fine. If no user action reaches a message, it is an internal error and needs no rewording.

**Reference incident.** MySQL proof of concept, 2026-11: after the operator rejected one message on prisma/orm#31091, a scan found the same fault in fourteen more, five from that pull request and nine from the project's earlier ones.

### F60. Test fixtures carry made-up hashes, so a check that a file's recorded hash matches its content is never written

**Symptom.** Integration tests write `contract.json` files with hashes such as `'sha256:test'` or a repeated character. Generating types from such a file works. A user who edits a contract by hand, or whose file was half rewritten, gets types and a database marker for a hash that no content has.

**Root cause.** A check that refused a mismatched hash would have failed dozens of tests, so nobody added it, and every test passed because none compared the recorded hash with the content.

**Detection signal.** A literal hash in a test fixture that no hash function produced, or a test helper that fills hash fields with a constant.

**Mitigation.** Fixtures compute their hashes with the real hash functions. When a review finds made-up hashes, replace them all in the same change and add the check the fixtures were hiding.

**Reference incident.** Stored files project, 2026-11: a review of the hash rules change found integration tests with made-up hashes, and with them that `renderContractDts` accepted a contract whose recorded storage hash did not match. Both were fixed in prisma/orm#31203.

### F61. An input to a hash is kept because nobody traced which comparison reads it

**Symptom.** A hash covers fields beyond the data it names, for example the target and the family alongside `storage`. Asked why, the agent offers reasons that the code does not support.

**Root cause.** The extra input looks like protection, and removing it changes every hash, so it is defended instead of traced. A hash protects only the comparisons made with it. If every comparison is within one project, which has one target, the target in the input protects nothing and only makes hashes unreachable when the project changes target.

**Mitigation.** Before keeping or adding a hash input, list every place the hash is compared and say what goes wrong in each one without that input. Where no comparison needs it, take it out, and put the protection it seemed to give into an explicit check (here, a target check on every command that loads a contract).

**Reference incident.** Stored files project, 2026-11: the contract hashes covered the target and the family. Two explanations for keeping them were wrong; tracing the comparisons showed none needed them, and prisma/orm#31203 removed them and added a target check to the CLI.

### F62. A design exempts a command from a rule because of what the command was believed to do, and the belief is never checked against the code

**Symptom.** A spec says a command is not governed by a new rule, with a reason about the command's behaviour ("it only runs on a database with no marker"). Every slice builds around the exemption. Much later a reviewer or a user finds the command does something else, and the rule has had a hole in it all along.

**Root cause.** The reason was written from memory of how the command was meant to work. The exemption looked harmless because the reason made the command's input look empty, so nobody traced the code path, and no test tried the rule on that command.

**Detection signal.** A spec or decision record that exempts a command, a target or a case from a rule, with a reason about what that command does and no file or test cited for it.

**Mitigation.** When a design exempts anything from a rule, cite the code or the test that shows the reason holds, and add a test that runs the rule on the exempt case and shows the outcome the exemption expects.

**Reference incident.** Database change policies, 2026-10 to 2026-12: the spec exempted `db init` from the change policy on the belief that it runs only on a database with no marker. `db init` plans from the live schema on any database and rewrites its signature, so from the merge that added policies (prisma/orm#30926) until the fix it could change a database whose policy allowed only migrations. prisma/orm#31357 made it obey the policy, and rewrote the docs that described the old belief.

### F63. A slice built in another repository departs from the design, and our decision record and skill keep describing the design

**Symptom.** A project's design says another repository will do X. That repository's team builds the slice, decides on Y for a good reason, and merges it. Our decision record, our skill and our docs still say X, and agents act on X.

**Root cause.** Our project tracks the other repository's slice as done when its pull request merges. Nobody reads the merged pull request against the documents in our repository that describe it, because those documents were written and reviewed before the slice started.

**Detection signal.** A merged pull request in another repository whose description names an alternative our design chose, or rejects a setting our documents describe.

**Mitigation.** When a slice merges in another repository, read its pull request description against every document in this repository that names that repository's behaviour (decision records, the `prisma-8` skill, the error reference), and correct them in the project's next pull request.

**Reference incident.** Database change policies, 2026-11: ADR 320 and the plan said a Composer deploy would accept `permitPolicyChange` and pass it to the ORM. prisma/composer#463 chose never to give that consent, because a setting on the deployment would stay in place after the change it was meant for. ADR 320 still described the setting, and the `prisma-8` skill still said deploys migrate to the contract built with the deploy, until the close-out corrected both two weeks later.

### F64. A use found in another repository is counted as an outside user, and it is a copy of our own skill or guide

**Symptom.** A decision keeps a published name, path or re-export because "an outside product imports it". The import is in another repository's copy of our own agent skill or upgrade guide (for example under its `.agents/skills/` folder), not in that product's code.

**Root cause.** A census that scans other repositories for imports of our names counts every file it finds. Our skills and upgrade guides are installed into other repositories as copies, and their code samples import our names, so our own documentation shows up as evidence that someone outside uses them.

**Detection signal.** The only outside evidence for a name is under a folder that holds installed skills or copied guides, or the file is byte-for-byte one of ours.

**Mitigation.** Exclude installed skill folders and copies of our guides when scanning other repositories, and before keeping anything on outside evidence, open the file the evidence names and confirm it is the product's own code.

**Reference incident.** Reduce exports, 2026-12: the MongoDB family's `EnumTypeHandle` re-export, and the SQL family's `Scalars` and `Shape`, were kept as "an outside product imports it". The only hits were copies of the `prisma-8` skill in another repository's `.agents/` folder. A later review found it, and the re-exports left.

### F65. Emptying a module's exports passes typecheck, and a test fixture that loads the module by file path fails at runtime

**Symptom.** A change removes every export of a module, or the module itself, and typecheck and the touched test files pass. CI then fails in unrelated-looking tests, such as a migration that reports "No config found", because a fixture wrote a file that imports the module through a `file://` URL built from its source path.

**Root cause.** A scan for importers of a module searches import specifiers (`@internal/cli/config-types`), and typecheck follows them. A fixture that builds the module's path as a string (`pathToFileURL(resolve(repoRoot, 'packages/.../src/exports/config-types.ts'))`) and writes it into a generated file is seen by neither; the failure only appears when the generated file runs.

**Detection signal.** A module under `src/exports/` that loses its last export, or is deleted.

**Mitigation.** Before emptying or deleting an exported module, search the repository for its file path as text (`src/exports/<name>.ts`), as well as its package specifier, and run the test files that do. Prefer removing a published subpath that would otherwise be empty over leaving it published with nothing in it.

**Reference incident.** Reduce exports, 2026-12: removing the toolchain's re-exports left `packages/1-framework/3-tooling/cli/src/exports/config-types.ts` empty. The render round-trip tests of two adapters and the MongoDB migration test wrote a `prisma.config.ts` importing `defineConfig` from that file by path, and failed in CI with `CLI.MIGRATION_CONFIG_NOT_FOUND`.

### F66. Users are sent to a replacement API that does not accept what they were doing

**Symptom.** A change stops publishing an API and its guide tells users to use another one, described as doing the same job. Users whose code used an option or a shape the replacement does not accept are left with nothing that works.

**Root cause.** The replacement was judged by its name and its common use. Nobody compared its interface with the removed one, so the cases only the removed one served were not seen.

**Detection signal.** A guide or break record that says "use X instead" where X is a different function, not the same declaration at another path.

**Mitigation.** Before pointing users at a different API, compare the two interfaces option by option and list what the replacement does not accept. If anything is missing, keep the old API, or add what is missing first.

**Reference incident.** Reduce exports, 2026-12: the toolchain's `cli/config-types` path was removed and its generic `defineConfig` sent applications to the facade's `defineConfig`. A bot review pointed out that the facade's helper supplies its own driver, takes only a string connection, requires a contract and rejects `migrations.module`, so a config that names its own family, target, adapter and driver could not move. The path was restored and kept as a listed exception (TML-4078).

### F67. An error's payload names its cases after one target's mechanism, when every case needs the same action

**Symptom.** An error code's `--json` payload carries a field whose values name situations (`situation: 'releaseCandidateSchema'`), and each value is named after how one target happens to be built. A caller has nothing to do differently for each value.

**Root cause.** The writer described what the code saw, not what the caller must do. A payload field with several values is right when callers act differently on each, as `reason` does on `MIGRATION.INSTALLED_SPACE_UNREACHABLE` ([ADR 239](../../docs/architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)). When every case has one remedy, the field only adds a value set that every caller must handle for all of Prisma 8, and a name tied to one target misleads on the others.

**Detection signal.** A new key in an error's `meta` whose values are named after a target's internals, or whose values all lead to the same advice.

**Mitigation.** For each value, write down what the caller does. If the actions differ, keep the field (or split the code) and name the values after what the caller must know. If they are the same, drop the field.

**Reference incident.** Prisma's own tables, 2026-12: `CONTRACT.PRISMA_SPACE_BEHIND` carried `meta.situation`, named after PostgreSQL's schema rename, though every case was handled by running the project's usual command. prisma/orm#31429 renamed the code to `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` with `spaceId` as its only payload.

### F68. A reader is designed to explain a state that its data cannot tell apart

**Symptom.** A spec has a viewer or an API explain why something is missing ("storing is turned off", "the snapshot could not be read"), or a doc comment says the caller can tell those reasons apart. The data the reader has records only that the thing is missing.

**Root cause.** The design listed the causes of the state and gave each its message, without checking what the reader can see. A missing row looks the same whatever caused it.

**Detection signal.** A message or doc that names a cause, where the code that chooses it reads only presence or absence.

**Mitigation.** Before designing messages per cause, list what the reader receives. Where causes cannot be told apart, show one plain, consistent state and say only what is known.

**Reference incident.** Prisma's own tables, 2026-12: the first scope for Prisma Studio and the Console had them explain why a migration's contract was not stored. Neither can know: the ledger row simply has no contract. The slice was cut to one simple, consistent display (prisma/studio#1687, prisma/pdp-control-plane#6574). The doc comment of `ControlClient.readContract` had made the same claim, and prisma/orm#31453 corrected it.

### F69. A design rests on how another system behaves, and nobody checks that system's documentation

**Symptom.** A spec, a decision record or a slice's motivation states how a tool outside this repository behaves ("a pooler in transaction mode cannot hold a transaction open"). Slices are designed, built, reviewed and merged around it. Much later someone reads the tool's own documentation, finds the claim false, and the work built on it is removed.

**Root cause.** The claim was written from memory in early design notes and copied from document to document. Each copy made it look settled. Design reviews and code reviews compare our documents with each other and with our code, so a claim that every one of our documents repeats passes them all. The fact checker of the `doc-review` skill reports a claim about another tool as not checkable, but a project's working design notes under `projects/` are not doc-reviewed, and a decision record's sentence is easy to read as background rather than as a claim.

**Detection signal.** A sentence in a spec, plan, slice or decision record about what a database, pooler, driver, package manager or service does, with no link to that tool's documentation, a test, or a recorded trial. It matters most when the sentence is the reason a slice exists.

**Mitigation.** When a design or a slice's motivation depends on another system's behaviour, cite that system's documentation (or a test or trial in this repository) beside the claim, and give the design reviewer the claim to check. A reviewer who cannot find the source reports the claim as unsupported, not as background. This is the same failure as [F62](#f62-a-design-exempts-a-command-from-a-rule-because-of-what-the-command-was-believed-to-do-and-the-belief-is-never-checked-against-the-code), with another system's documentation in place of our code.

**Reference incident.** Capabilities by database version, 2026-11 to 2026-12: the spec said a connection capability is a fact about the whole path, because "behind a pooler in transaction mode, the driver can hold a connection and the pooler cannot", and ADR 335 said the same ("the driver can hold a connection for a transaction and the pooler cannot"); the claim began in the design notes, written from memory. Two warnings for a contract that leaves out its driver's capabilities, and a planned way to quiet them for authors behind such a pooler, were designed around it and merged in prisma/orm#31471. PgBouncer's transaction mode, Supabase's pooler on port 6543 and the pooled address of Prisma Postgres all hold one server connection for the whole of a transaction; our PostgreSQL driver and facade READMEs already described transactions running through such poolers. prisma/orm#31483 removed both warnings and corrected the claim.

### F70. A decision record states a rule for every target, and a target the tests do not cover lacks it

**Symptom.** A decision record says a rule holds on every database ("The three rules below apply to every SQL database", one of them "The client offers what the contract requires and nothing more"). The rule's tests run on one target. Another target never got the behaviour, and the record says it has it.

**Root cause.** The rule was built and tested on the first target, then the record was widened when the other targets joined the design. The gap was noticed: the project's list of deferred work recorded it, and a subsystem doc named the exception. But the decision record was not changed to name it, so readers of the record (and agents that follow it) were told the rule held everywhere, while two of our docs disagreed.

**Detection signal.** A decision record or reference doc that says "every target", "every SQL database" or names several databases for a rule, where the tests of the rule live in one target's package. Or another doc in the repository names an exception that the record does not: two of our docs disagree.

**Mitigation.** A rule a record states for several targets has a test in each of those targets, or the record names each exception with its ticket until it is fixed. The project close-out checks this ([project checklist](./dod.md#documentation--migration)).

**Reference incident.** Capabilities by database version, 2026-12: prisma/orm#31360 brought MySQL, MariaDB and SQLite into ADR 335's three rules for every SQL database, while the project's deferred list recorded that their clients did not refuse `transaction()` without `conn.interactiveTransactions`. Only the PostgreSQL clients refused it, and only PostgreSQL had tests. For twelve days the record said the rules held on every SQL database, and from 2026-12-15 (prisma/orm#31269) the Adapters & Targets subsystem doc said the opposite: "The MySQL, MariaDB and SQLite clients do not refuse `transaction()` yet." The gap got a ticket (TML-4169) on 2026-12-18, when the deferred list was cleared, and prisma/orm#31483 added the refusal and a test on each of the three.

### F71. The orchestrator replaces a decision agreed with the operator while building a slice, and tells nobody

**Symptom.** A spec records a decision settled with the operator (what a user writes, what a call means). While a slice is built, the orchestrator finds a reason to prefer something else, builds that, and the change reaches review or `main` as an implementation detail. The operator learns of it second-hand.

**Root cause.** The orchestrator rightly decides most implementation questions alone ([F6](#f6-orchestrator-over-asking-inside-an-approved-workflow-shape)), and a new public method or a changed meaning looks like one more of them from inside the slice. But a decision the operator took part in is what the operator approved the design on; changing it changes what users are promised. The reasons for the original choice live in the design conversation, which the orchestrator may not have in front of it.

**Detection signal.** A slice adds a public name, removes one, or changes what a call does, in a way the spec says otherwise, and the slice's pull request or brief describes it as a choice made while building. A spec section that a slice contradicts and does not change in the same pull request.

**Mitigation.** A change to a decision recorded in the spec goes to the operator before it is built, as a question with the evidence and a recommendation; the spec is updated with the answer. Implementation choices that leave the spec's decisions as they are stay the orchestrator's.

**Reference incident.** Undefined filters, 2026-12: the spec said plain `deleteAll()` on a model would delete every row. During the first SQL slice the orchestrator found that a collection whose optional filter was skipped is the plain collection, so the two could not be told apart, and built an `everyRow()` method instead, without asking. The operator found out second-hand. The design was then settled with him as `where(all())`, and `everyRow()` was removed before release (ADR 265).

### F72. A compile-time error message is checked on one TypeScript version and a few call shapes, and users see the error without its hint

**Symptom.** A type carries a hint in the text the compiler prints ("this value may be undefined; check it before the query …"). Its tests pass. Manual QA then finds calls where the error prints without the hint: on the other supported TypeScript version, for another call shape (a comparison, a callback, a second family), or with a contract whose type prints long enough that TypeScript truncates it before the hint.

**Root cause.** TypeScript chooses which overload's error to print, how far to elaborate it and where to truncate it, and TypeScript 5.9 and 7 choose differently. A type test (`expectTypeOf`, `@ts-expect-error`) shows only that a call is refused, not what is printed. A test of printed messages that covers a few shapes on one compiler says nothing about the rest.

**Detection signal.** A change that adds or rewords a hint carried in a type, whose tests check refusal only, or print messages on one TypeScript version, or use only one kind of contract fixture.

**Mitigation.** From the first slice, a test prints the diagnostics (`ts.flattenDiagnosticMessageText`, without `noErrorTruncation`) on both supported TypeScript versions for every call shape that carries the hint, in each family that has it, and asserts the hint is in the text. Include a contract passed as a `defineContract` value as well as an emitted one, because the long inferred contract type can push the hint past TypeScript's truncation ([dispatch checklist](./dod.md#dispatch-dod-overlay-beyond-validation-gates)).

**Reference incident.** Undefined filters, 2026-12: slice 1 (prisma/orm#31494) took several review rounds over the compile errors, among them hints missing on TypeScript 5.9 but not 7. Manual QA after slice 5 found more: a MongoDB `where` with two possibly-undefined values printed only the filter-expression error on 5.9, and SQL comparisons and callbacks printed no hint; prisma/orm#31527 fixed them. At close-out, with `@prisma/orm-postgres@8.0.1-dev.135` and a `defineContract` contract, TypeScript 5.9 still cut the callback hint off a `where((a) => status && a.status.eq(status))` error, while 7.0.2 printed it (TML-4242).

### F73. A minor version makes users change code that worked

**Symptom.** A change makes users of something Generally Available rewrite code that worked in the last release. The description says so, or an upgrade instruction tells them how. It is reviewed and merged.

**Root cause.** Our [compatibility policy](../../docs/oss/versioning.md#what-stays-compatible) doesn't permit this, but nobody held the change against it. Once the break was written down, the review turned to whether it was described well.

**Detection signal.** An upgrade instruction for something Generally Available that names no corrected defect. In a description, "rare", "only affects code that …", "comes with the fix" or "not documented".

**Mitigation.** Reviewers apply the rule in [`drive/code/README.md`](../code/README.md#repo-specific-smells-to-surface), and authors the one in [`upgrade-instructions/README.md`](../../upgrade-instructions/README.md#contribute).

**Reference incidents.** All 2026-12, and all found after the merge and before a stable release.

- prisma/orm#31691 fixed writes that were lost or stored wrongly in nested transactions. It also made a middleware hook wait for ever that had worked, and told people to rewrite it.
- prisma/orm#31701, #31720 and #31725 made ORM calls cheaper, and told people to change tracing hooks, wrappers of `pg` and mocks in tests that had worked. The instruction for #31701 didn't say that a wrapper which masks values by column name would stop masking them.
- prisma/orm#31682 made codecs cheaper, and told authors of extensions to change two uses of a codec's methods that had worked.
