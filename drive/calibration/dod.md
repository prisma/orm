# Definition of Done — overlays + validation gates

Canonical DoD (the shape) lives in [`drive-build-workflow` § Post-flight: per-dispatch DoD](https://github.com/prisma/ignite/blob/main/skills/.pilot/drive-build-workflow/SKILL.md#4-post-flight-per-dispatch-dod-with-intent-validation). This file holds the **team's overlays + validation gates** — the concrete items the agile orchestrator checks at handoff time, in addition to the canonical items each scope already requires.

> **Inherited by every project spec.** This file is the team's DoD floor; per [`drive-specify-project`](https://github.com/prisma/ignite/blob/main/skills/.pilot/drive-specify-project/SKILL.md), every project's `## Project Definition of Done` section inherits these items and adds project-specific conditions on top — it does not restate them.

Overlays grow by retro accretion (per [`README.md § Maintenance discipline`](./README.md#maintenance-discipline)): a retro reveals a handoff-time gap, the matching scope's overlay grows by one item. Never delete — overlay items become baseline.

## Dispatch-DoD validation gates

### Always-run

```bash
pnpm typecheck                  # catches the bulk of consumer-site issues
pnpm --filter <pkg> lint        # biome check --error-on-warnings, per touched package — CI's "Lint" job
```

> **`lint` is a separate CI job, not a side-effect of typecheck.** `pnpm typecheck` + `vitest` will pass with an unused import or a formatter diff still on disk; biome's `noUnusedImports` + formatter only fire under `pnpm lint`. Skipping it is how a dispatch reports green and CI comes back red — see [`failure-modes.md § F14`](./failure-modes.md#f14-dispatch-reports-validation-green-but-ci-is-red-dispatch-gates-didnt-mirror-ci).
>
> **Typecheck must cover the package's `test` project too.** CI compiles tests; a package whose `typecheck` script is `src`-only will miss a `TS6133`-class error in `test/**`. For such packages also run `tsc -p tsconfig.test.json --noEmit`.

### Conditional

```bash
pnpm lint:deps              # when imports/exports/architectural structure changes
pnpm --filter <pkg> test    # each package whose source or tests changed
# when changes affect PGlite / PG / mongo paths, the emit / migrate / run cycle, or a command's behaviour: the integration and e2e files that cover them (F44)
pnpm fixtures:check         # when IR / emitter / serialiser changes
pnpm --filter <pkg> test --coverage   # every package whose source or tests changed, shared ones included: CI's Coverage check enforces each package's own thresholds
pnpm check:upgrade-coverage --mode pr --prev <PR base sha> --head HEAD   # when packages/3-extensions/** or examples/** change
```

> **Upgrade coverage runs against the PR's base, not `main`.** CI passes `--prev <base sha>`. For a stacked PR the base is the previous slice's head, so a fragment on that base branch does not count and every stacked PR needs its own `upgrade-instructions/pending/<name>/` declaration (an `extension` or `app` file with `changes: []` when the change is additive). The local default base is `origin/main`, which hides this; pass `--prev $(git rev-parse <base-branch>)`. See [`failure-modes.md § F36`](./failure-modes.md#f36-stacked-pr-fails-upgrade-coverage-because-the-fragment-lives-on-its-base-branch).
>
> **Per-package test invocation.** To gate a single package, use `pnpm --filter <pkg> test` (e.g. `pnpm --filter @internal/migration-tools test`). `pnpm test:packages -- <name>` is **not** a package filter — the `-- <arg>` is a workspace-wide vitest *path* filter, so it matches every path containing `<name>` (adapters, CLI, …) and red-fails on unrelated infra (e.g. a postgres `ECONNRESET`, a missing `prisma-next` bin). Use the `--filter` form for a per-package gate; pair it with `cd <pkg> && pnpm typecheck` for a package-scoped typecheck.

### Brief-specified

A brief may add gates specific to the work:

- Specific test files that must pass (e.g. a known regression after a substrate change).
- Specific PGlite tests (e.g. cross-namespace-fk, unbound-namespace integration tests).
- Grep gates from [`grep-library.md`](./grep-library.md).
- Diff-stat sanity checks ("no demo migration snapshot should change unless intentional").

### Cadence

- **Per-commit** (during the dispatch): typecheck and any grep gates the brief specifies.
- **End-of-dispatch**: typecheck, the touched packages' tests and lint, `lint:deps`, and brief-specified gates.
- **Every package, integration and e2e test must pass before the PR merges.** Locally you run your own packages' tests and the files that cover your change; CI runs the full suites, because the machine is shared ([`running-tests.mdc`](../../.agents/rules/running-tests.mdc)).
- **The orchestrator picks the gate.** It does not ask the operator to confirm an inferred gate list; it writes the gate into the plan and states it.
- **Orchestrator-side post-dispatch**: re-run the grep gates independently; spot-check the diff for spec compliance; run intent-validation.

## Dispatch-DoD overlay (beyond validation gates)

- [ ] Brief's referenced [`failure-modes.md`](./failure-modes.md) entries were checked during execution and noted as "avoided" in the dispatch summary.
- [ ] No new TODOs left behind by this dispatch.
- [ ] Per-commit messages reference the source spike artifact / slice spec where appropriate.
- [ ] If the dispatch touched test fixtures: `fixtures:check` passes; drift in unrelated fixture files is investigated, not committed.
- [ ] If the dispatch renders SQL, lowers an AST, or validates user input, the reviewer brief grants an execution budget and names the three SQL probes from [`failure-modes.md § F34`](./failure-modes.md#f34-the-in-loop-reviewer-passes-sql-lowering-by-reading-it-a-review-that-runs-the-code-finds-injection-and-invalid-sql): a hostile value through every public entry point, the new construct compiled through every wrapper on its path and run on a database, and each cited database rule quoted and tested on both sides. "Trust the implementer's gates" never means "read only".
- [ ] If the dispatch changes a codec (code that encodes and decodes stored values), the reviewer brief grants an execution budget and names the three codec probes from the same entry: build each value the way the driver produces it, write with the raw driver a stored document the codec must refuse and read it back, and remove the fix to show which test fails.
- [ ] If the dispatch parses text the database reports back (defaults, type names, introspection output), the reviewer brief grants an execution budget and names the three probes from [`failure-modes.md § F35`](./failure-modes.md#f35-code-that-parses-database-reported-text-passes-review-by-reading-it-only-a-comparison-with-what-the-database-returns-finds-wrong-values): the real column created on PGlite and its reported text read back, each newly accepted value compared with what the database itself says about the same object (the stored value after `INSERT ... DEFAULT VALUES` for a default, a catalog query for a type name or other introspection output), and every check that compares the code with itself named along with the independent check that would fail. `db verify` agreeing with infer is not evidence of a correct value.
- [ ] If the change alters the SQL of a write (adds a subquery, a join or a lock), the reviewer runs many concurrent writes through the ORM against each database it reaches and checks that none deadlocks. One-connection tests cannot show this. ([F58](./failure-modes.md#f58-a-rewrite-that-makes-a-write-statement-run-passes-every-single-connection-test-and-deadlocks-under-concurrent-writes))
- [ ] If the change adds or edits an error message, the reviewer reads it as a user would: it says what the user has, what is wrong with it, and what to change, without our function names or internal terms. If there is nothing that they would do where the error reaches them, it says what happened and gives no advice ([F46](./failure-modes.md#f46-advice-that-a-refusal-or-error-prints-is-checked-by-reading-it-and-following-it-loses-data-or-does-not-work)). ([F59](./failure-modes.md#f59-a-user-facing-message-describes-the-problem-through-our-function-names-or-internals))
- [ ] If the change adds a check on something the user supplies, the reviewer lists every way that thing can be supplied and confirms the check runs on each. Example: a contract given to the config as a file path was checked, and one given as an object was not.
- [ ] If the change adds or rewords a hint carried in a type (text the compiler prints), a test prints the diagnostics on both supported TypeScript versions for every call shape that carries it, in each family, with a `defineContract` contract as well as an emitted one, and asserts the hint is printed; a type test that only shows the call is refused is not enough ([F72](./failure-modes.md#f72-a-compile-time-error-message-is-checked-on-one-typescript-version-and-a-few-call-shapes-and-users-see-the-error-without-its-hint)). (Added 2026-12-21, undefined filters.)
- [ ] If the change rewrites code samples in docs or READMEs, the reviewer checks that each rewritten sample still does what the old one did, because nothing type-checks them. Example: a sample was moved to a call that accepts the same plan but does not return its rows, and the code after it still read rows.

## Slice-DoD overlay

In addition to the canonical slice DoD:

### Plan-side items

- If the slice touches `packages/3-*-extensions/**`, the slice plan must include a `pnpm fixtures:check` dispatch step.
- If the slice touches package boundaries / imports, the slice plan must include `pnpm lint:deps`.
- If the slice changes typed surfaces consumed elsewhere, the slice plan must include a downstream `pnpm typecheck` after the producing package's `pnpm build`.
- If a slice adds a test that needs a database server or another service, the plan names the CI job that runs the test, that job starts the service, and the test fails in CI when the service is missing (it may skip locally). (Added 2026-11-19, MySQL proof of concept: four MySQL integration files skipped in CI for the whole project.)
- If a dispatch adds a JavaScript or TypeScript file outside a package, `projects/` included, the checks include `pnpm lint:ratchets`: CI's Lint job runs it over those files too. (Added 2026-10-07, lsp-find-references: a QA driver under `projects/` failed CI's Lint job on a bare `throw new Error`.)

### PR-side items

- [ ] Linear issue moved to `Ready to be merged` (the team's terminal-before-merge state).
- [ ] PR title is in conventional-commit form (`type(scope): description`); the Linear ticket is in the description.
- [ ] PR description follows `drive-pr-description` shape (decision-led, narrative).
- [ ] PR linked to its Linear issue via GitHub integration (auto-close on merge works).
- [ ] No `projects/` references in long-lived files added by the slice (per the doc-maintenance rule; grep gate in [`grep-library.md`](./grep-library.md)).
- [ ] Before enabling auto-merge, after the last merge of `main`: run the checks that only the merge queue or CI's Lint job runs. That is the PSL print sweeps (`test/integration/test/psl-print/every-postgres-contract-roundtrip.integration.test.ts` and the other `psl-print` files) when the slice changes contracts, columns or printing; every journey that runs a changed command ([`failure-modes.md § F44`](./failure-modes.md#f44-a-change-in-what-a-command-does-passes-pr-ci-and-fails-in-the-merge-queue-in-integration-tests-the-slice-never-touched)); and `pnpm lint:ratchets` (the cast, throw and framework vocabulary ratchets) and `pnpm check:upgrade-coverage --mode pr --prev <PR base sha> --head HEAD`, which `lint:agent` skips. `grep -rhoE "run: pnpm [a-z:-]+" .github/workflows/*.yml | sort -u` lists the single-line `pnpm` steps in the GitHub workflows; read the workflows for steps it misses, such as multi-line `run` blocks. (Added 2026-10-21, raw-columns: the queue dropped one slice for an unrun print sweep and another for an unrun journey and the vocabulary lint.)

- [ ] After merging `main`: if the merge resolved conflicts with a change `main` made to the same code, run a review round on `git diff <main commit> <merge commit>` before asking for review ([`failure-modes.md § F51`](./failure-modes.md#f51-a-merge-of-main-that-resolves-a-large-overlapping-change-goes-to-review-as-if-it-were-not-new-work)); if `main` had a release bump, `git diff <release commit> HEAD -- upgrade-instructions/releases/` is empty ([`F52`](./failure-modes.md#f52-a-release-bump-archives-pending-upgrade-instructions-and-the-branchs-later-edits-land-in-the-released-copy)). (Added 2026-10-28, datetime-convenience-types.)
- [ ] If the slice changes what an existing type name means: every PSL and TypeScript source under `test/` and `examples/` that writes the name is checked, and the integration files that emit them are run ([`F53`](./failure-modes.md#f53-a-name-changes-meaning-and-a-hand-written-source-that-fixturescheck-does-not-emit-keeps-the-old-meaning)). (Added 2026-10-28, datetime-convenience-types.)
- [ ] Before enabling auto-merge: the PR's head commit on GitHub is the commit just pushed (`gh pr view <n> --json headRefOid`), because the queue tests whatever head it sees when the PR enters. And if the slice changes the text of a message, `test/integration` has been searched for the old text and the files that assert it have been run. (Added 2026-11-20, scalar-convenience-types: the queue dropped the SQLite slice for a head it read ten seconds after the push, and for a value-object test that asserted a reworded decimal error.)
- [ ] Before enabling auto-merge: every review thread on the PR is resolved, by a fix or by a reply that says why not; bot reviewers count. The command that lists open threads is in [`pr/README.md § Merge queue needs every review thread resolved`](../pr/README.md#merge-queue-needs-every-review-thread-resolved). (Added 2026-10-27, mongo-authoring-structure: slice 1 merged with four open CodeRabbit threads, found only at close-out.)
- [ ] If the slice changes code that `defineContract`, a pack descriptor or the runtime reaches: run `pnpm size:build` in `examples/bundle-size` (it builds the workspace, then bundles) on the branch and on the PR base ref (`main`, or the base branch of a stacked PR), compare the metafiles, and explain any growth in the PR description before CI's size report asks. (Added 2026-10-27, mongo-authoring-structure: both slices grew a client bundle and the cause was traced only after CI reported it.)
- [ ] A follow-up ticket is written after reading the code it names, not from the pull request's summary. Example: four tickets written from a summary named the wrong places or described a mechanism the code does not have, and each was rewritten.

### QA-side items

- [ ] `drive-qa-plan` script exists + ≥1 `drive-qa-run` report exists.
- [ ] No unresolved 🛑 Blocker findings.
- [ ] Script names **both** consumer audiences (see [`patterns.md § Consumer audiences`](./patterns.md#consumer-audiences)) where relevant — OR explicit "N/A — no user-observable change" with a one-line rationale.
- [ ] If the change affects what an editor shows, QA checks the editor itself, not only the language server's replies: the edit that was applied, where the cursor ends up, and the suggestions that follow, with any editor setting they need turned on.

#### Slice-close ritual (added 2026-05-21 retro)

The orchestrator MUST walk the slice spec's `## Slice Definition of Done` checklist verbatim before handing off to the PR-opening skill, marking each item ✓ / ✗ / N/A-with-rationale. A `READY FOR PR` reviewer verdict in `reviews/code-review.md` covers reviewer-scope items (typically SDoD1-SDoD3 + the validation-gate items) but **does not** cover items the reviewer cannot see — manual-QA (the QA-side items above), `projects/`-reference scrubs in long-lived files, or any other team-specific overlay item. Treating "reviewer SATISFIED" as proxy for "DoD satisfied" is a known orchestrator failure mode in this codebase; the explicit checklist walk is the calibration that prevents it.

- [ ] **Sync `origin/main` before the final validation + push** (added 2026-05-30 retro). Merge `origin/main` into the branch *before* opening the PR; for a stacked PR, merge `main` into its base branch first, then the base into the child. Then re-run tests as [`running-tests.mdc`](../../.agents/rules/running-tests.mdc) says for a merge of `main`. A branch that validated green against a stale base can still red-fail CI when a sibling change on `main` moved a shared shape (a status row gaining a field, an output envelope changing). Catching this locally costs one merge; catching it in CI costs a babysit round. See [`failure-modes.md § F14`](./failure-modes.md#f14-dispatch-reports-validation-green-but-ci-is-red-dispatch-gates-didnt-mirror-ci).

## Project-DoD overlay

Beyond the canonical project DoD items:

### Repo-wide gates

- [ ] `pnpm lint:deps` clean.
- [ ] `pnpm build` clean (turbo cache OK).
- [ ] `pnpm fixtures:check` clean.
- [ ] If the project introduces a new package: `architecture.config.json` updated; `pnpm lint:deps` passes the new layering.
- [ ] If the project ships a feature that changes the demo or examples: demo runs end-to-end against the new feature.

### Reached the user

- [ ] The spec's opening example has been run from published packages with no version forced, after the releases that carry the project, as written or with the closest stand-in a user can install when the example names a package we do not have; the close-out pull request says which. All slices merged is not this check: a change on `main` that no release carries has reached nobody. When users get the feature through the `prisma` CLI, two releases carry it: an ORM release, then a CLI release, because the CLI pins the toolchain to an exact version. Under the stream exception below, this run may instead be an open item in the stream plan.
- [ ] A report from the project's intended user during the project is answered, fixed or ticketed before close-out, because it is the only evidence that does not come from our own assumptions.
- [ ] Upgrade instructions and release notes for a released version say only what its tag contains. Check the tag before writing that a release fixes something. (All three added 2026-11-24, external-target-integration: the project was reported finished with its changes merged and unreleased, and a release's upgrade guide described a fix the release did not carry.)
- [ ] A change the project needs in another repository, such as a docs site page that teaches a path the project removes, has a ticket by the time the slice that needs it merges. Close-out checks it was made; one that was not is recorded in the intent check as a gap with its ticket, and the close-out pull request says the gap is accepted. A note in the plan that it changes "in the next docs pull request" has no owner. (Added 2026-12-16, reduce exports: two docs site pages still taught paths a release had removed three weeks earlier; TML-4077.)
- [ ] A docs site pull request for behaviour no release carries yet stays a draft until the release is published, and is checked against the published package and the error reference generated for that release before it merges; the docs site teaches what users can install. (Added 2026-12-21, undefined filters: the docs fact check found the draft describing behaviour no release had.)
- [ ] When no release carries the project yet and it belongs to a stream whose plan tracks the release, the close-out may run first, as an exception to the first item: the project's row in the stream plan lists the release and the run of the opening example as open items with an owner, and the close-out pull request and the retro entry say no release carries the project yet. Holding the close-out only kept a finished project's folder open. (Added 2026-12-15, additions that break: the close-out waited for a release the stream plan already tracked, until the operator asked why.)

### Documentation & migration

- [ ] Each slice built in another repository has its merged pull request read against this repository's decision records, skill and docs that describe that repository's behaviour, and any difference corrected ([F63](./failure-modes.md#f63-a-slice-built-in-another-repository-departs-from-the-design-and-our-decision-record-and-skill-keep-describing-the-design)). (Added 2026-12-14, database change policies.)
- [ ] Each rule a decision record of the project states for several targets ("every SQL database") has a test in each of those targets, or the record names the exception and its ticket ([F70](./failure-modes.md#f70-a-decision-record-states-a-rule-for-every-target-and-a-target-the-tests-do-not-cover-lacks-it)). (Added 2026-12-18, capabilities by database version: the record said every SQL database refused `transaction()` without its capability, and only PostgreSQL did.)
- [ ] Long-lived docs migrated to `docs/` (per the doc-maintenance rule); subsystem / patterns docs updated if the project affects them.
- [ ] Any new architecture docs are linked from `docs/architecture docs/`.
- [ ] References to `projects/<project>/**` removed from the codebase (per the doc-maintenance rule).
- [ ] `projects/<project>/` deleted from the repo.

### Linear close-out

- [ ] Linear Project marked Completed (or Cancelled with rationale in final status update).
- [ ] Original promoted ticket (if applicable) reflects project completion (comment or status update).
- [ ] Final status update on Linear Project links the close-out retro.

### Manual-QA roll-up

- [ ] Every slice that touched user-observable surface has a `drive-qa-plan` script + ≥1 `drive-qa-run` report; no unresolved 🛑 Blocker findings; [`drive/qa/README.md`](../qa/README.md) updated if the project surfaced new audiences or coverage-gate gaps.

### ADR audit (final-retro item)

Walk `design-decisions.md`, and the decisions section or decision log of the project `spec.md` if it has one, for any decision that hasn't migrated to an ADR. If unmigrated decisions exist that are architecturally durable (cross-cutting, hard to reverse, affect future work), block close-out until they have ADRs — closing with un-ADR'd architectural decisions is a known close-out failure mode.

## Test-dispatch brief overlay

When a dispatch's primary deliverable is a test, the brief must state what the test **proves** and on which surface — not merely "the test passes."

Two failure modes from a single PR review (PR #765): a walking-skeleton test was modified to keep passing after a schema change (seeding a row, threading an id), but those additions proved nothing about the FK — the test would have passed identically with the FK removed. In the same PR, a cascade test used raw SQL for a model that the ORM fully owns; raw SQL is correct only for the non-navigable cross-space table that has no ORM surface. A "claims preserved" acceptance criterion would have caught both: the first because the claim about the FK was gone; the second because the surface was wrong.

Acceptance criterion to add to test-dispatch briefs: **"The test fails if and only if the behaviour it claims to verify is removed or broken, and it exercises that behaviour through the right surface (ORM for ORM-owned models; SQL for non-navigable cross-space tables)."**

_(Living; add overlays as the team discovers them.)_
