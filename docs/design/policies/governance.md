---
type: Policy
title: "Governance"
description: "Who decides on changes to Prisma ORM, and what a contribution has to meet before it is merged. For example, one team of maintainers owns the whole repository, and one of them has to approve each pull request. Decisions on the architecture are recorded in ADRs, which are corrected in place when a decision changes, and each commit is signed off under the Developer Certificate of Origin, without a Contributor License Agreement. How a version is published belongs to \"Releases\", and what may break to \"Versions and support\"."
x-belongs-to: "/README.md"
---

# Governance

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../../README.md) leads to all other pages. <!-- recall -->

This page describes how Prisma 8 is governed today. It is deliberately descriptive of the current reality rather than aspirational — projects with one team and a small contributor base do not benefit from formal governance theatre. Expect this to evolve as the contributor base grows; that evolution will be written down here when it happens.

## Maintainer team

Prisma 8 is maintained by [`@prisma/ORM-TS-Maintain`](https://github.com/orgs/prisma/teams/orm-ts-maintain) — a single GitHub team that owns the entire codebase via a flat [`CODEOWNERS`](../../../.github/CODEOWNERS) rule. Subsystem-level ownership rules may be introduced later as the team grows; for now, one team owns everything.

Membership in the maintainer team is at Prisma's discretion. There is no documented progression path from external contributor to maintainer at this time.

## Decision-making

Decisions are reached by **maintainer consensus on the relevant PR or issue thread**. There is no formal "lazy consensus" 72-hour silence-equals-assent rule — concretely, a maintainer reviews and approves, and that's the merge signal. CODEOWNERS enforces that at least one approving review from the maintainer team is required to merge to `main`.

### Where a decision is written down

**The design docs hold the design, and the decision records support them.** The page of a subject and the design docs below it explain how a part of Prisma ORM works, and which principles it follows. An Architecture Decision Record (ADR) gives the reasons for one choice within this design. So read the design docs first, and if a record contradicts them, question the record.

**A design doc describes how the system behaves and why, without details of the implementation,** such as the names of internal classes and files, or the order of internal steps. So it goes out of date only when the behaviour or the design changes, and not when somebody rewrites the code. The model, the principles and the architecture that was chosen on purpose aren't such details, although no user would notice if they changed, because a rewrite has to keep to them: for example, that a migration is an edge between two contracts, or which part may depend on which. In doubt, a passage is part of the design, and stays.

**Each decision stands on the page of its subject, with its reason.** [The list of the subjects](../../README.md) says what belongs to each. If the decision is about how Prisma ORM may change, it stands in the policy on this.

**A decision that is architecturally significant also gets an Architecture Decision Record (ADR)** in [`docs/architecture docs/adrs/`](../../architecture%20docs/adrs/), which says what was decided, and why. A decision is architecturally significant if it affects the structure, the qualities of the whole, what Prisma ORM depends on, its interfaces, or how it is built. A choice that is small and local needs no page: a PR description is sufficient.

**The refusal of a feature stands on [Declined features](../subjects/declined-features.md),** with the reason and what to use instead, or that nothing exists. It also says what would reopen the decision, if that is known. Write it down if the next contributor or agent would otherwise propose the feature. Don't do so for every pull request that is declined, or for a choice that the code already makes. If an ADR or another page has the decision already, add no second text: name Declined features in the metadata of that page, under `x-concerns`.

Whoever declines a request for a reason that stands nowhere yet drafts the text from the maintainer's words. A maintainer's approval of that pull request is consensus, as above. If the text is an ADR, its status is `Proposed` until then, and `Accepted` afterwards.

An ADR takes the next free number. The number of a deleted ADR is never free ([list](../../architecture%20docs/adrs/README.md#numbers-that-are-not-used-again)).

**A new binding page also needs an *Entry* for each of its decisions,** a short copy that agents search. [How to search for decisions and record them](../../onboarding/Knowledge-Base.md) says how.

### Changing a decision

**To change a decision, correct every text that states it, the ADR included, in the same pull request.** The ADR then states the decision as it is now, as if it had always been so. The former design moves to its alternatives, with the reason against it. The ADR keeps its number, and Git keeps the old text.

**Don't write a new ADR for the change.** A new ADR is only for an architecturally significant decision that no ADR has yet, and a changed decision is not a new one.

This departs from the usual practice, in which an accepted ADR is never changed and a later one supersedes it. People and agents act on the ADR that they find, and rarely look for a later one. So each ADR has to be current.

**Delete an ADR if nothing of it is true any more and no decision has taken its place in it,** for example because its decision is part of another ADR now:

- Move what is still valid, and the rejected design with the reason against it, to the ADR that has the decision now.
- Correct every text that refers to the deleted one.
- Add its number to the [numbers that are not used again](../../architecture%20docs/adrs/README.md#numbers-that-are-not-used-again).

If a published package or skill links to the deleted ADR, keep a short page at its path that names the other one.

## Contributor provenance

Prisma 8 uses the [Developer Certificate of Origin (DCO) 1.1](https://developercertificate.org/), not a Contributor License Agreement. Every commit on a PR must include a `Signed-off-by:` trailer matching the commit author. The full mechanics are in [`CONTRIBUTING.md`](../../../CONTRIBUTING.md#developer-certificate-of-origin-dco).

DCO was chosen over CLA because it is the lightweight standard used by Linux, Kubernetes, and a large fraction of the modern OSS ecosystem; it lowers contribution friction without giving up the legal grounding we need.

## License

Prisma 8 is licensed under [Apache-2.0](../../../LICENSE). All publishable workspace packages declare `"license": "Apache-2.0"` in their `package.json`; this is enforced in CI. See [`supply-chain.md`](./releases/supply-chain.md) for the validation details and the Apache-2.0 §4(d) NOTICE-propagation audit.

## Code of Conduct

Participation is governed by the [Code of Conduct](../../../CODE_OF_CONDUCT.md). Reporting channels are documented there.

<!-- recall:begin -->

## More on this subject

**Undivided Page**

- [PR CI pipeline](../../oss/ci-pipeline.md): It decides how CI stays fast and still blocks a bad merge: the whole integration suite runs only in the merge queue, required jobs are never skipped, test results are never reused, and only documentation-like changes skip the heavy work. It explains the jobs, the build cache, how a change is classified, and the check of bundle sizes.
- [Triaging external contributor PRs](../../oss/pr-triage.md): It decides what a pull request from outside has to meet: which version line takes what, when it is stale and closed, whose comments count as a maintainer's decision, and that only an accepted decision record or a maintainer's own words justify a refusal. It explains how to check that CI is safe to run, that a bug is real, and that a feature fits the direction.

**Pages of other subjects that concern this one**

- [ADR 336: CI finds breaking and accidental API changes against the last release](../../architecture%20docs/adrs/ADR%20336%20-%20CI%20finds%20breaking%20and%20accidental%20API%20changes%20against%20the%20last%20release.md) (Versions and support): CI compares each pull request with the last release: it compiles type tests and that release's example apps against the build. A break fails unless it is recorded with a reason. The record permits nothing: the reason names what does, and reviewers check it. A break in an export whose own name begins with `ea_`, `preview_` or `rc_` passes without a record, with two exceptions. Each package commits a list of its API, `api.txt`. A pull request has to name and justify each change to it.

**Pages that aren't binding**

- [How to search for decisions and record them with Recall](../../onboarding/Knowledge-Base.md): How to search for what has been decided with Recall, and what to do when you change a page in `docs/`, record or change a decision, get a conflict in Git, or see the check fail.

<!-- recall:end -->
