# Recording a Drive finding

A finding is something a `drive-*` skill run ran into that a maintainer should act on. It is a Linear ticket in team TML, related to [TML-2567](https://linear.app/prisma-company/issue/TML-2567) so the open tickets in its related list are every open Drive change; the repository keeps no list of them ([Open process changes](README.md#open-process-changes)). A lesson that has already landed is not a finding: a calibration lesson goes in [`calibration/`](calibration/README.md), and a team convention in its category README ([where calibration belongs](calibration/README.md#when-calibration-belongs-somewhere-else)).

## When to record

Record a finding when either is true:

1. **Action-worthy by a maintainer.** Would a maintainer changing the skill body in prisma/ignite, or this repository's project-context README, act on it?
2. **Repeatable friction.** The next operator running this skill is likely to hit the same thing.

Skip it when:

- The run was routine, with no surprises.
- Something went well and needs no action.
- It was a one-off typo or an external blocker (a CI flake, the network) the skill did not cause.
- A ticket already covers it: comment on that ticket instead. If that ticket is closed, the problem has come back: reopen it, say where it recurred, and check it is related to TML-2567.

## Tags

Tag each finding with one of:

- **`friction`**: slowed the run or needed the operator to step in.
- **`gap`**: the skill didn't know how to do something it arguably should.
- **`surprise`**: the skill did what its text says, but the text felt wrong.
- **`boundary`**: friction between two skills (handoff, naming, file convention).

## The ticket

Write the ticket's description in this shape:

````markdown
## 2026-05-21 · drive-create-spec · friction

Skill assumed the project already had a Linear ticket; spec creation
stalled when the operator hadn't filed one. The skill should offer to
file one inline when missing rather than refusing.

**Suggested action:** add a "no Linear ticket?" branch at DoR check that
offers to file one inline before proceeding.

**Upstream candidate?** Yes — affects every consumer with Linear.
````

Fields: the date, the `drive-*` skill that surfaced it, the tag, a one-paragraph summary, and optionally a suggested action and whether the change belongs in the skill in prisma/ignite (upstream) or in this repository's `drive/` notes.

## History

This protocol began as the recording rules of a two-week trial of the Drive skills (2026-05-19 to 2026-06-02), when they still lived in this repository. Findings were then logged in a `findings.md` beside each category README. Those logs were checked on 2026-12-18: findings that had landed, or only recorded what happened, were dropped, and the open ones became Linear tickets. The trial's suggestions for the skills in prisma/ignite are collected on [TML-2567](https://linear.app/prisma-company/issue/TML-2567).
