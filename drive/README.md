# Drive: project-context memory for prisma-next

This directory is **prisma-next's home for project-context Drive memory** — the team's accumulated lessons, calibrations, and conventions overlaid onto the canonical Drive skill bodies.

Per the **protocol-as-memory** architecture, the methodology has two memory homes:

- **Canonical skill bodies** (in `.agents/skills/drive-*/SKILL.md`, eventually pulled from upstream `prisma/ignite`). Portable methodology — the protocol every team adopts.
- **Project context** (here). Team-specific protocol — the calibration the team has accumulated, plus the operational conventions for integrating Drive with the team's tracker, branch conventions, and tooling.

Both are loaded by drive-* skills at workflow entry. Both are human-readable and human-runnable (workflow vs atomic skill tiers — operators can run steps manually without invoking skills). A team member who hasn't invoked a single drive-* skill can read these directly to consult the team's protocol.

## Calibration (cross-cutting)

[`calibration/`](calibration/README.md) is the **single home for the team's accumulated calibration** — sizing anchors, model-tier routing, DoR / DoD overlays at every scope, the failure-mode catalogue, the grep library, and the patterns the team has learnt to recognise. Calibration is cross-cutting (one failure mode informs multiple categories' overlays), so it lives in one place rather than smeared across the category READMEs.

Every category README links out to the relevant calibration files; skills load both.

## Category READMEs (operational conventions)

Each category README documents how this team operates the matching skill — the per-team conventions that don't shift with retro accretion the way calibration does.

| Category | Loaded by | Holds (operational) | Links to (calibration) |
|---|---|---|---|
| [`triage/`](triage/README.md) | `drive-triage-work`, `drive-start-workflow` | Ticket-shape patterns, "direct change vs slice in this repo" rules, Linear-sync conventions, promote / demote ceremony | `calibration/sizing.md` |
| [`spec/`](spec/README.md) | `drive-specify-project`, `drive-specify-slice` | Required sections beyond template | `calibration/patterns.md`, `calibration/failure-modes.md`, `calibration/dor.md`, `calibration/dod.md` |
| [`plan/`](plan/README.md) | `drive-plan-project`, `drive-plan-slice`, `drive-build-workflow` | Plan-shape conventions (file paths, dispatch-brief layout) | All of `calibration/` |
| [`project/`](project/README.md) | `drive-create-project`, `drive-close-project`, `drive-deliver-workflow`, `drive-plan-project` | Linear conventions, status-update cadence, ADR cadence, close-out destinations | `calibration/dor.md`, `calibration/dod.md`, `calibration/patterns.md` |
| [`pr/`](pr/README.md) | `drive-pr-description`, `drive-pr-walkthrough` | PR-title / body conventions, walkthrough conventions, Linear-issue conventions, Linear state conventions, commit-style rules | `calibration/dod.md` |
| [`qa/`](qa/README.md) | `drive-qa-plan`, `drive-qa-run` | Substrate locations, standard pre-QA gate, where QA artefacts live, when to mark N/A | `calibration/patterns.md`, `calibration/failure-modes.md`, `calibration/dod.md` |
| [`retro/`](retro/README.md) | `drive-run-retro` | Team-specific retro prompts, landing-surface preferences | (Retros *update* calibration, don't read from it) |
| [`health/`](health/README.md) | `drive-check-health`, `drive-deliver-workflow` | Drift-signal thresholds, pick-next heuristics, throughput baselines | `calibration/sizing.md` |

## Golden cases

[`golden-cases/`](golden-cases/README.md) holds the Drive briefs, acceptance sets and QA plans that the `drive-judge-harness` skill runs against this repository's history.

## Reconciliation loop

Lessons accumulate in `calibration/` from `drive-run-retro` invocations. When a lesson generalises across teams, it gets promoted to canonical via `drive-update-skills`. When a canonical body changes upstream, `drive-reconcile-skills` flags overlays that may now be redundant or contradictory.

The split between canonical (portable) and project-context (team-specific) is the load-bearing protocol-as-memory architecture. Don't move team-specific things into canonical; don't keep cross-team things only in project-context.

## Open process changes

Changes the Drive process needs. Drive's skills live in prisma/ignite, under [`skills/.pilot/`](https://github.com/prisma/ignite/tree/main/skills/.pilot). To record a finding, file a Linear ticket in team TML that stands on its own, then add one line here linking it. A lesson that has landed belongs in [`calibration/`](calibration/README.md) (for example [`failure-modes.md`](calibration/failure-modes.md)); a change still to be made belongs here. When a ticket is done or canceled, delete its line. Before filing, check this list and [TML-2567](https://linear.app/prisma-company/issue/TML-2567), which holds the Drive trial's remaining suggestions for ignite's skills. A change to a skill in prisma/ignite is recorded the same way, as a ticket and a line here related to TML-2567; the pull request to ignite is how that ticket gets done.

- Send the Drive trial's open suggestions to the Drive skills in prisma/ignite — [TML-2567](https://linear.app/prisma-company/issue/TML-2567)
- Validate the post-hoc trace parser against at least three instrumented runs — [TML-2728](https://linear.app/prisma-company/issue/TML-2728)
- Drive judge: correctness, failure-mode and operator-turn prompt sets, calibration and automatic retro — [TML-2736](https://linear.app/prisma-company/issue/TML-2736)
- Drive experiment engine: A/B runs, cross-run dashboard and CI regression check — [TML-2737](https://linear.app/prisma-company/issue/TML-2737)
- Drive failure modes: record that adding a required member to an interface that emitted contract.d.ts literals are checked against breaks every consumer — [TML-4199](https://linear.app/prisma-company/issue/TML-4199)
- Drive grep library: a type-narrowing change must count type tests and hand-written fixture types that write contract literals — [TML-4200](https://linear.app/prisma-company/issue/TML-4200)
- Drive sizing: a brief that adds a mechanism every family declares into under-counts its files by about half — [TML-4201](https://linear.app/prisma-company/issue/TML-4201)
