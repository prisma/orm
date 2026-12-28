# drive/project — project-context for project-level workflows

Loaded by `drive-create-project`, `drive-close-project`, `drive-deliver-workflow`, and `drive-plan-project`. Holds prisma-next's operational conventions for project-scope work — tracker integration, status-update cadence, slice-composition patterns, and close-out destinations.

> **Findings.** When a drive-* skill in this category runs into something a maintainer should act on, file a Linear ticket for it, as [Open process changes](../README.md#open-process-changes) in `drive/README.md` says. The quality bar is in [`drive/trial.md`](../trial.md).

## Calibration

Project-scope calibration lives in [`drive/calibration/`](../calibration/):

- [`drive/calibration/dor.md`](../calibration/dor.md) — project-DoR overlay (Linear Project, working branch, scaffold)
- [`drive/calibration/dod.md`](../calibration/dod.md) — project-DoD overlay (repo-wide gates, doc/migration, Linear close-out, manual-QA roll-up, ADR audit)
- [`drive/calibration/patterns.md § Slice-composition patterns`](../calibration/patterns.md#slice-composition-patterns) — sandwich / migration / canary patterns for project decomposition

## Linear conventions

- **Project creation.** Linear Projects are created via the `save_project` MCP tool.
- **Working-branch naming.** Project working branch is named with the Linear Project ID: `<tml-id>-<descriptive-slug>` (lowercased; hyphens). Example: `tml-2549-agile-agent-orchestration`.
- **Initial status update.** Links the project's spec.
- **State conventions.** Don't manually transition issues to a completed state; the GitHub integration handles it on PR merge (auto-transitions to the team's terminal state). Manual transitions before merge are fine (e.g. moving to `In review` when the PR opens).
- **Single-issue multi-slice auto-close.** When a whole project is tracked as one Linear issue, the GitHub integration auto-closes it on **every** slice-PR merge (each PR's title prefix matches the issue). The orchestrator must reopen after each merge — or prefer per-slice sub-issues under a parent issue, so auto-close fires per-slice. (Learned on lsp-interpreter-diagnostics: one issue, five reopens.) Per-slice tickets are not enough on their own: Linear also links a PR by the ticket id in its branch name, and closes that ticket when the PR merges. Name each slice branch after the slice's own ticket (`tml-3787-mysql`), not the parent's (`tml-3714-mysql`). (Learned on convenience types on other targets, 2026-11: every slice had its own ticket, but every branch started `tml-3714-`, so the parent closed when the first slice merged.)
- **Promotion / demotion.** Handled by `drive-triage-work`; see [`drive/triage/README.md`](../triage/README.md) for the ceremony.

## PR boundaries under mid-flight scope shifts

A stacked PR is justified only when its base PR is independently valuable to merge as-is. When a mid-flight scope addition rewrites an unmerged slice's internals, fold the two into one PR — the transient scaffolding then nets out of the diff entirely instead of costing two reviews. (Learned on lsp-interpreter-diagnostics: a stacked PR folded into its base after the operator flagged the review-time waste.)

Order slices by what they wait on. A slice that needs another project's unmerged change, and every slice that depends on it, goes after the slices that wait on nothing, and when part of a slice waits on unmerged work, ship the rest and move that part to a later slice. Before building a slice, list the open pull requests and recent merges that touch the same code, so a redesign on `main` is seen before the slice is built on the old code.

## Defects found while building belong to the project

A defect a slice's review or QA finds and does not fix becomes a slice of the same project, or a ticket that stands alone, at the moment it is recorded. A list of "still deferred" notes in the plan is read by nobody until close-out. (Added 2026-12-16, Prisma's own tables: the plan carried such notes under slice 5 until the operator asked for them to be a slice; slice 11 fixed them. See also [F57](../calibration/failure-modes.md#f57-a-row-in-a-projects-register-of-open-findings-is-marked-decided-by-a-test-and-no-slice-owns-it).)

## Slices built in other repositories

A session that builds a slice in another repository follows that repository's review rules, so its brief says who must approve the pull request before it merges. A bot reviewer's approval is not that approval unless the repository says so. (Added 2026-12-16, Prisma's own tables: a Studio slice merged on a bot's approval, so no person had read it before it reached Studio's main branch.) When the slice merges, read it against this repository's docs ([F63](../calibration/failure-modes.md#f63-a-slice-built-in-another-repository-departs-from-the-design-and-our-decision-record-and-skill-keep-describing-the-design)).

## Status-update cadence

- Linear Project status: update at slice-merge (`drive-deliver-workflow` does this implicitly via `drive-check-health`).
- Wider-team comms: optional, operator-set. Use `drive-post-update` for the cadence the project needs.
- Cross-team dependencies: surface in the project plan's `Dependencies` section; ping owners explicitly when a dependency is blocking.
- Release dependencies: when users get a feature only through a package release, the plan's `Dependencies` section names that release (package, version, and whether it is published yet), so the plan says when users can use the feature, not only when it merges. (Added 2026-09-24, orm-init-prisma7-detection final retro: the Prisma 7 path of `orm init` merged while the published `@prisma/orm-postgres` still predated the Prisma 7 contract source it needs.)

## ADR cadence

Projects that introduce durable architectural decisions (subsystems, patterns, conventions) write ADRs as part of close-out — `drive-close-project` migrates them into `docs/architecture docs/adrs/`. The mandatory-final retro is a natural surface for "did this project produce an ADR-worthy decision?"

The decision to have a new feature can't wait for close-out: a governing document contains it before the first PR that ships the feature merges, or that PR adds it. A spec under `projects/` is not a governing document. See [the policy on new features](../../docs/oss/new-features.md).

A decision record states rules. A question that is still open is settled before the record goes to the operator, not left in its text. (Added 2026-11-24, external-target-integration: a draft record said two points would be "settled when the code is read".)

## Close-out runs the close-out procedure

A project's `plan.md` close-out checklist is a reminder, not the procedure. Before starting, read this file, [`drive/retro/README.md`](../retro/README.md) and [`drive/calibration/dod.md`](../calibration/dod.md): they hold this repository's additions to the procedure. Close-out runs the close-out procedure of the `drive-process` skill (`references/close-project.md`, installed from [prisma/ignite](https://github.com/prisma/ignite/tree/main/skills/.pilot)) step by step: the final retro first, then the project DoD criterion by criterion with evidence, confirmation that every review thread on every slice PR is resolved by a fix or by a reply that says why not, the reference scan, file classification and prose audit, migration, and a close-out PR whose description carries the DoD block, the classification and the reference-strip summary. (Added 2026-10-27, mongo-authoring-structure: the first close-out PR filed tickets, linked them from an ADR and deleted the folder, and skipped the retro, the DoD block, the classification and two references; the operator sent it back.) Write the plan's close-out section as one line that points here, not as a checklist of its own. (Added 2026-11-24, external-target-integration: the plan again carried its own checklist, and the close-out started from it and deleted the folder before the retro.)

## Close-out moves reasons into docs, not notes

When a project's working notes hold something the permanent docs lack, write the durable fact and its reason into the doc that owns the subject, in that doc's own voice. Do not copy the notes. Leave out measurements from one run, figures no test checks, surveys of other libraries, upstream bug ids for code paths we do not use, and anything that would need "measured once" or "observed on" in front of it. (Added 2026-11-19, MySQL proof of concept: one-run timings went into a driver README.)

## Close-out destinations

`drive-close-project` uses these defaults when migrating long-lived methodology out of `projects/<project>/`:

| Source pattern under `projects/<project>/` | Destination root |
| --- | --- |
| `principles/**.md` | `docs/<project>/principles/` |
| `model.md`, `vocabulary.md`, `glossary.md`, `domain-model.md` | `docs/<project>/` (top-level of project subtree) |
| `workflow.md`, `process.md` | `docs/<project>/` |
| `*-conventions.md` | `docs/<project>/` |
| `adrs/**.md`, `decisions/**.md` | `docs/architecture docs/adrs/` (use the repo's ADR numbering — surface to operator before assigning) |
| `calibration/**` | **Lift** into [`drive/calibration/`](../calibration/) (not migrated as docs). Same lift-then-delete pattern as worked-example pollution; see `drive-close-project` step 4.5. |

Index doc: `docs/<project>/README.md` (created at migration time).

Transient artefacts (deleted at close, never migrated): `spec.md`, `plan.md`, `problem-statement.md`, `*-restructure.md`, `migration-plan.md`, `design-decisions.md` (decisions that needed preservation should already be ADRs by close-out), `retros.md`, `trial.md`, project-level `README.md`, `specs/`, `plans/`, `assets/` (unless explicitly tagged "keep").

A project `spec.md` that carries a decisions section or a decision log is treated like `design-decisions.md`, not as a plain transient file. Before deleting it, map every decision to its durable home (an ADR, a reference doc, a package README, a Linear issue, or code that enforces it) and put the mapping in the close-out PR. A decision that is architecturally durable (cross-cutting, hard to reverse, or shaping future work) needs an ADR, exactly as the ADR audit in [`dod.md`](../calibration/dod.md#adr-audit-final-retro-item) requires for `design-decisions.md`; a README, reference doc, Linear issue or enforcing code is enough only for decisions that are not. A decision with no home is written into the matching ADR or README in the same PR. (Learned on remove-dbgenerated, 2026-09-24: the spec was deleted first, and two decisions, list-column defaults and what `contract infer` prints, existed nowhere else until the close-out PR added them to ADR 129.)

Ambiguous-by-default: anything not matching the rules above. `drive-close-project` surfaces these to the operator at classification time — never silently classified.
