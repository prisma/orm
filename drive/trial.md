# Drive trial — framing + recording protocol

> **The trial window has ended.** Its findings were checked on 2026-12-18: those that landed or only record what happened were dropped, and the open ones are lines in the Drive section of [`docs/follow-ups.md`](../docs/follow-ups.md#drive), each with a Linear ticket. A new finding is filed the same way. The quality bar and tags below still apply.

> **Trial window:** 2026-05-19 → 2026-06-02 (two weeks). Linear synthesis ticket: [TML-2567](https://linear.app/prisma-company/issue/TML-2567/drive-trial-synthesise-findings-and-prepare-upstream-pr-to-ignite).

## Why we're trialling

The Drive skill set (the `drive-*` family in `skills-contrib/`) and its supporting principles (under `docs/drive/principles/`, migrated from the `drive-domain-model` project) are new. They formalise a Kanban-shaped workflow around Agile-style triage, sizing, briefs, retros, and project-context memory. We want to validate them through real use before sending the canonical bodies upstream to `prisma/ignite` for cross-team adoption.

The trial answers three questions:

1. **Did it work?** Could the skills be invoked end-to-end against real work without the operator having to fight them?
2. **Did it provide value?** Did the rituals (triage verdicts, brief discipline, DoR/DoD, retros, health checks) measurably improve the way work moved, or were they ceremony?
3. **Did it solve the problems we set out to solve?** Specifically: agent drift, scope creep, lost context across runs, expensive operator-side recalibration, decisions evaporating between sessions.

The end-of-trial synthesis (per the Linear ticket) produces a report of problems + suggested actions, and is the basis for the single upstream PR to ignite.

## Recording protocol

Every `drive-*` skill execution may produce one or more **findings**. A finding is a Linear ticket plus a line in the Drive section of [`docs/follow-ups.md`](../docs/follow-ups.md#drive).

### Quality bar — when to record

Record a finding when **any** of these is true:

1. **Action-worthy by a maintainer.** Would a maintainer changing the canonical skill body (or its project-context README) act on this? If yes, record.
2. **Repeatable friction.** The next operator running this skill is likely to hit the same thing. If yes, record.
3. **First-use of a skill or skill combination.** The first end-to-end run is worth a brief "first-run notes" entry regardless of outcome — calibrates expectations and gives the synthesis report a baseline.

**Skip when:**

- Routine successful invocation with no surprises.
- One-off operator typo or external blocker (CI flake, network) not caused by the skill.
- The thing is already a ticket — comment on it instead of duplicating.

### Tags

Each finding is tagged with one of:

- **`friction`** — slowed down the run or required operator intervention.
- **`gap`** — skill didn't know how to do something it arguably should.
- **`win`** — skill did something unexpectedly well; worth amplifying.
- **`surprise`** — skill behaved correctly per its spec but the spec felt wrong.
- **`boundary`** — friction at the boundary between two skills (handoff, naming, file convention).

### Format

The ticket holds the finding; the line in `docs/follow-ups.md` says it in one sentence and links the ticket. The stanza below is the shape of the ticket's description.

````markdown
## 2026-05-21 · drive-create-spec · friction

Skill assumed the project already had a Linear ticket; spec creation
stalled when the operator hadn't filed one. The skill should offer to
file one inline when missing rather than refusing.

**Suggested action:** add a "no Linear ticket?" branch at DoR check that
offers to file one inline before proceeding.

**Upstream candidate?** Yes — affects every consumer with Linear.
````

Fields:

- Date (ISO).
- Skill name (the `drive-*` skill that surfaced the finding).
- Tag from the list above.
- One-paragraph summary.
- Optional: **suggested action** (what would resolve this for the next run).
- Optional: **upstream candidate?** — yes / no / maybe, one-line rationale. Influences how the synthesis ticket routes the finding.

## Updating this doc

If the recording protocol needs to change mid-trial (clarify a tag, add a quality-bar item, change the synthesis target), update this doc directly. Don't fork the protocol per category — keep one source of truth.
