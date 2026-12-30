# Security policy

## Reporting a vulnerability

**Please report security issues privately. Do not open a public GitHub issue.**

Use GitHub's **[Private vulnerability reporting](https://github.com/prisma/orm/security/advisories/new)** form on this repository to send a confidential report. The form is the preferred channel: it routes the report directly to the maintainers, captures structured detail (affected package, version, reproduction), and allows us to coordinate a fix and disclosure with you in a private thread.

If you cannot use GitHub's form for any reason, you may instead email `security@prisma.io`. Reports filed there will be triaged into the same workflow.

When reporting, please include:

- The affected `@prisma/*` package and version (or the `prisma` CLI).
- A reproduction or proof-of-concept, where possible.
- Your assessment of severity and impact.
- Any disclosure timeline you are working under.

## What to expect from us

- **Acknowledgement within 5 business days.** We commit to replying to your report within five business days from receipt. The acknowledgement may not contain a fix or a full assessment yet — it confirms we have received the report and assigned an owner.
- **Coordinated disclosure.** Once we agree on the impact, we will coordinate a fix, a release plan, and a disclosure timeline with you. We aim to resolve high-severity issues quickly; lower-severity issues may be batched into a regular release.
- **Credit.** With your permission, we will credit you in the release notes / advisory for the fix.

We are still establishing public response-time and patch-time SLOs; the 5-business-day acknowledgement is the only commitment in writing today.

## Scope

In scope — we accept reports against any of the following published packages:

- The `prisma` CLI package.
- All `@internal/*` packages published to npm — including the `target-*`, `adapter-*`, `driver-*`, `extension-*`, `mongo-*`, and `sql-*` families, plus the framework / authoring / tooling packages. The canonical list is whichever `@internal/*` packages appear on npm under that scope at any given time.

Out of scope (please do not file vulnerability reports for these):

- Code under the `examples/**` and `test/**` workspaces. These are not published and are not intended for production use.
- Bugs in transitive dependencies that do not impact our published surface — please report those upstream.
- Vulnerabilities that require an attacker to already have shell access on the developer's or operator's machine.
- Issues only affecting the documentation or marketing site.

## Supported versions

| Line | Supported |
| --- | --- |
| Prisma 8 | The latest release |
| Prisma 7 | The latest `7.x` release, until eighteen months after release 8.0 was published |

[Supported versions](./docs/oss/versioning.md#supported-versions) says what each version receives.

- **Within a major version, only the latest release receives security fixes.** We do not backport them: once 8.1 is published, a fix ships in the next release, and never for 8.0. To get it, upgrade.
- **When a new major version is published, the previous one receives critical fixes and security fixes for 12 more months.** Prisma 7 is the one exception, with eighteen months.
- **A security fix may change behaviour,** even of something Generally Available, when the fix needs it. The release notes say so. [What stays compatible](./docs/oss/versioning.md#what-stays-compatible) says what else may change in what is Generally Available.

Prisma 7 is maintained on the [`v7` branch](https://github.com/prisma/orm/tree/v7) of this repository. Report against the latest `7.x` release, and expect the fix to land there.

For the supply-chain practices that protect published `@internal/*` packages — license declarations, npm provenance attestations, the Dependabot cooldown window, and the `NOTICE`-propagation audit — see [`docs/design/policies/releases/supply-chain.md`](./docs/design/policies/releases/supply-chain.md).

## What this document does *not* commit to

- A fixed time-to-patch SLO. We have not committed to one publicly because we cannot guarantee one yet. The 5-business-day acknowledgement is the only firm commitment.
- A pre-issued PGP key. If you need encrypted communication beyond GitHub's transport, request a key in your initial report and we will reply with one.
- Compensation, bug bounty, or hall-of-fame programs. None are offered at this time.

## Public advisories

When a fix lands, the corresponding advisory will be published via [GitHub Security Advisories](https://github.com/prisma/orm/security/advisories) and may be assigned a CVE.

Every Prisma 8 security fix is listed under "Security fixes" in the [release notes](./docs/releases/README.md) of the release that ships it.
