---
type: Policy
title: "Releases"
description: "How a version is published, by whom, and how the way there is protected: rights of the CI workflows, provenance, licenses and dependencies of what is published, release notes. For example: only a workflow on the main branch publishes. What a version number says belongs to \"Versions and support\"."
x-belongs-to: /README.md
---

# Releases

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. [The documents of Prisma ORM](../../README.md) leads to all other pages. <!-- recall -->

A release of Prisma ORM is published only by the workflow [`Publish to npm`](../../../.github/workflows/publish.yml), and only from the main branch. Only maintainers can merge the pull request that starts it.

- **Every package carries a provenance attestation,** which ties it to this repository and to the run that built it.
- **No npm token is stored for this.** The workflow signs in to npm through trusted publishing.
- **The version of each package follows from its maturity level** ([ADR 330](../../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md)). Nobody writes a version by hand.

[Releasing](../../oss/releasing.md) has the reasons and the procedures, and [Supply chain](releases/supply-chain.md) says how what we publish is protected. The [security policy](../../../SECURITY.md) says how to report a vulnerability, and which versions get a fix.

<!-- recall:begin -->

## More on this subject

**Policy**

- [Supply chain](releases/supply-chain.md): How the way from the source to a published package is protected. For example, each package declares the license Apache-2.0 and is published with a provenance attestation, no workflow may use `pull_request_target`, and new versions of dependencies wait some days before we take them, except for security updates. Who publishes, and in which steps, belongs to "Releases". How a contribution from outside is judged belongs to "Governance".

**Undivided Page**

- [Releasing](../../oss/releasing.md): It decides who can publish, that only one workflow does so and only from `main`, that the version in the root `package.json` names the release, that `latest` moves in a separate, approved step, and that each release is a new minor version. It explains how to cut a release, move or roll back `latest`, change a package's maturity level, and test the release tooling.
- [Release notes](../../releases/README.md): It decides that each release needs a committed file with its notes, in which order these list the changes, and what counts as a bug fix, a breaking change or a change to undocumented detail, which each pull request has to state. It explains how to write an entry, with examples and a template.

**Pages of other subjects that concern this one**

- [ADR 330: A maturity level is written in a package's version and an API's name](../../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md) (Versions and support): Early Access, Preview and Release Candidate show in a package's version (`8.3.0-ea.0`) or at the start of an API's name (`preview_search`). There are no feature flags, and no other word such as "experimental". A GA package depends only on GA packages, and never goes below GA within a major version. The record also sets the version ranges between our packages and in applications, and the npm tags.

<!-- recall:end -->
