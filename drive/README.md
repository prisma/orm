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

Changes the Drive process needs are Linear tickets in team TML; this repository keeps no list of them. [`trial.md`](trial.md) says what is worth recording and the shape of the ticket.

- **Search first.** Look in Linear, including [TML-2567](https://linear.app/prisma-company/issue/TML-2567), which holds the Drive trial's remaining suggestions for the skills in prisma/ignite. If a ticket covers it, comment there; if that ticket is closed, reopen it and check it is related to TML-2567.
- **File a ticket** that stands on its own.
- **Relate every Drive finding to TML-2567.** Its open related tickets are the set of open Drive changes, which is how a retro or an ignite pull request finds them all; for a change to a skill in prisma/ignite, the pull request to ignite is how the ticket gets done.
- **A lesson that has already landed** is not a ticket: a calibration lesson goes in [`calibration/`](calibration/README.md), for example [`failure-modes.md`](calibration/failure-modes.md), and a team convention goes in its category README ([where calibration belongs](calibration/README.md#when-calibration-belongs-somewhere-else)).
