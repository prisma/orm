# OSS posture

This directory documents the **policies and posture** that govern Prisma 8 as an open-source project — how decisions are made, how dependencies are managed, how releases are produced, and how external contributions are handled.

These pages are written for maintainers and curious contributors who want to understand the *reasoning* behind a policy, not just the rule itself. Audience-facing documents that GitHub surfaces by convention — [`CONTRIBUTING.md`](../../CONTRIBUTING.md), [`SECURITY.md`](../../SECURITY.md), [`CODE_OF_CONDUCT.md`](../../CODE_OF_CONDUCT.md), [`LICENSE`](../../LICENSE) — remain the primary entry points for their respective audiences. The pages here cross-reference those files; they don't duplicate them.

## Audience map

| If you are… | Read… |
| --- | --- |
| A would-be contributor | [`CONTRIBUTING.md`](../../CONTRIBUTING.md) |
| Reporting a vulnerability | [`SECURITY.md`](../../SECURITY.md) |
| A current or prospective maintainer | [Governance](./governance.md) |
| Proposing or adding a new feature | [New features](./new-features.md) |
| Triaging incoming contributor PRs | [PR triage](./pr-triage.md) |
| Curious about supply-chain hygiene | [Supply chain](./supply-chain.md) |
| Wondering how PR CI is structured for cost | [PR CI pipeline](./ci-pipeline.md) |
| Asking which version line takes a change, or how long Prisma 7 is maintained | [Versioning](./versioning.md#supported-versions) |
| Finding out what is supported, what a version means and what stays compatible | [Versions and support](./versioning.md) |
| Cutting a release (or auditing how) | [Releasing](./releasing.md) |

## Pages in this directory

- [`governance.md`](./governance.md) — Maintainer team, decision-making model, DCO basis, ADR pointer.
- [`new-features.md`](./new-features.md) — Which changes need a decision in the governing documents, which need none, and which documents these are.
- [`supply-chain.md`](./supply-chain.md) — License declarations, NOTICE audit, npm provenance, Dependabot soak window.
- [`ci-pipeline.md`](./ci-pipeline.md) — How PR CI builds once, caches deterministic tasks, and skips heavy work on inert diffs.
- [`pr-triage.md`](./pr-triage.md) — Criteria for triaging external contributor PRs: fork-CI safety, version-line scope, direction fit, staleness, and the verdict vocabulary.
- [`versioning.md`](./versioning.md) — For contributors, summarising the [published policy](https://www.prisma.io/docs/versioning-and-support) users read: which versions are supported, the four maturity levels, what stays compatible within a major, version numbers, and how to upgrade.
- [`releasing.md`](./releasing.md) — For maintainers: who can publish, how the root version and the release plan decide what is published, the publish workflow and its checks, and the release procedures.
