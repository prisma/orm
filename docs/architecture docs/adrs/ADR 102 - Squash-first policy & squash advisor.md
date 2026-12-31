---
type: ADR
title: "Squash-first policy & squash advisor"
description: "Prisma is meant to suggest regularly combining old migrations into one baseline, from the empty database to the newest contract, so that the graph stays small. It only suggests this, by age and number of migrations, and teams can switch it off. A baseline is for new databases only."
x-belongs-to: "/design/subjects/migrations.md"
---

# ADR 102 — Squash-first policy & squash advisor

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

## Context

Migration histories tend to accumulate branches and long paths, increasing pathfinding complexity and review burden. Our model supports baselines that collapse a set of edges into a single ∅ → H_latest edge embedding the destination contract. We want a default squash-first posture that nudges teams toward a small active migration history while keeping history auditable

## Problem

- Long migration histories hurt determinism, performance, and comprehension
- Parallel edges and orphans appear more often in large migration graphs
- Teams need a gentle, configurable way to keep migration graphs small without mandating a committed graph index

## Goals

- Encourage short active migration histories via regular baselines
- Provide clear, actionable suggestions and one-command automation
- Keep policy flexible across teams and environments
- Preserve safety and auditability

## Non-goals

- Automatic graph surgery on feature branches
- Removing historical edges from the repo
- Replacing code review of migration operations

## Decision

Adopt a squash-first default posture with a Squash Advisor implemented on the Advisors framework (ADR 101)

**Relationship to ADR 028:**
- ADR 028 defines the migration structure (file model, schemas, on-disk formats) and available operations (squash, rebase, prune)
- This ADR defines the policy layer: when, why, and how teams should use those operations
- Together, these ADRs implement graph hygiene as composable primitives (structure + policy)

### Policy defaults

- Suggest squashing when the newest edge since the last baseline is older than 14 days
- Suggest squashing when >20 edges exist since the last baseline
- Do not suggest until there are at least 5 edges since the last baseline

Teams can tune or disable these defaults

### Advisor rules

- **squash.age-window** evaluates newest migration age since last baseline and emits a warn advisory with evidence `{ lastBaselineAt, newestMigrationAt, days }`
- **squash.edges-since-baseline** evaluates migration count since last baseline and emits a warn advisory with evidence `{ count }`
- **squash.baseline-missing** warns when the repo has no baseline and more than minEdgesBeforeSuggest migrations exist

### Suggested actions

- A command in the namespace `migration` invokes the squash mechanics defined in ADR 028. A baseline is an ordinary migration from the empty contract, so it needs no noun or command of its own ([Migrations](../../design/subjects/migrations/commands.md#a-migration-is-kept-as-files-and-to-migrate-is-to-run-it)). The advisor recommends when to run this command based on policy thresholds (age, edge count, etc.)
- In PPg, a "Generate baseline PR" action opens a PR with the proposed baseline and a summary of migrations to be collapsed

### Safety rules

- Baselines are for new environments only
- A database whose contract signature names a contract other than the empty one never runs a baseline, because a baseline starts at the empty contract. Such a database continues along the existing paths ([ADR 001](ADR%20001%20-%20Migrations%20as%20Edges.md))
- CI in enforce mode can block merges when thresholds are exceeded without an accompanying baseline PR

Technical enforcement of these rules is handled in ADR 028 (contract signature checks, baseline application logic).

## Configuration

```json
{
  "advisors": {
    "mode": "suggest",
    "rules": {
      "squash.age-window": { "level": "warn", "windowDays": 14, "minEdgesBeforeSuggest": 5 },
      "squash.edges-since-baseline": { "level": "warn", "maxEdgesSinceBaseline": 20 },
      "squash.baseline-missing": { "level": "warn" }
    }
  },
  "squashPolicy": {
    "exemptLabels": ["long-lived", "regulatory"]
  }
}
```

- Teams that prefer long histories can set `advisors.mode: "off"` and optionally adopt a committed graph index
- Exempt labels may suppress suggestions for specific branches or edges

## Relationship to ADR 028

- **ADR 028** defines: migration structure, file formats, and available operations (squash, rebase, prune)
- **This ADR** defines: the policy layer that recommends when and how to use those operations
- **Together**: they form a complete graph hygiene system where 028 provides mechanisms and 102 provides policy

## Consequences

### Positive

- Keeps migration graphs small and pathfinding simple without enforcing a graph index
- Makes baseline creation predictable and auditable
- Reduces CI noise and increases determinism

### Negative

- Another decision point for teams with unique compliance requirements
- Additional CLI surface and PR automation to maintain

### Mitigations

- Advisor defaults are gentle and configurable
- Baseline creation is opt-in
- Archived edges remain available for audit and visualization

## Alternatives considered

- **Mandatory graph index**
- **Aggressive automatic squashing**
- **Relying solely on documentation for migration hygiene**

## Implementation notes

- Implement `migrate graph status` to compute migrationsSinceBaseline and lastBaselineAt
- Implement the command that squashes, to produce ∅ → H_latest with embedded destination contract
- Mark previous migrations as archived: true, and take them only for a database whose contract lies within the squashed range
- PPg adds a PR annotation with a button to generate a baseline PR

## Testing

- Fixtures with and without baselines, varying migration counts and ages
- PPg PR flow tests creating a baseline PR from advisories

## References

- ADR 101 — Advisors framework
- ADR 028 — Migration ledger & squash semantics
- ADR 039 — Migration graph path resolution & integrity
