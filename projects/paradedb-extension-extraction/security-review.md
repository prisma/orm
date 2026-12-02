# Security review: prisma/orm-extension-paradedb

Reviewed on 2026-12-01 from the clone at `79fa3ed` (identical to the remote `main`), the live repository settings read with `gh` as `wmadden-electric`, and the npm registry's metadata for `@prisma/orm-extension-paradedb`. Nothing was changed.

## Summary

The CI and publish workflows are built carefully: no `pull_request_target`, a read-only default token, every action pinned, the npm identity held by one job in a `main`-only environment, no npm token anywhere, and a tarball that ships only `dist`, the README and the license. The weak point is the human side of the path to npm: an approval is not tied to the commit that merges, a push to `main` publishes with no person approving the release, and about 21 accounts can push, including the whole company through one team and three AI-agent accounts, two of them with admin rights. Close that with three setting changes (stale approvals dismissed, last-push approval required, a required reviewer on the `npm-publish` environment), take admin away from the agent accounts, and have someone with npm rights confirm what the trusted publisher entries on npm actually say.

## Findings, most severe first

### 1. An approval survives later pushes, so code nobody reviewed can merge and publish (High)

What I saw: the only ruleset on `main` (`rulesets/28381741`) has `"dismiss_stale_reviews_on_push": false` and `"require_last_push_approval": false`. The repository has `"allow_auto_merge": true`. `publish.yml` lines 18–21 publish on every push to `main` that changes `packages/orm-extension-paradedb/package.json`, and the `npm-publish` environment has only a branch policy, no required reviewers (`environments` response: `protection_rules: [{type: branch_policy}]`).

The attack: anyone with write access opens a harmless pull request and gets a code owner's approval. They then push one more commit that raises the version and adds a payload, either in `src/`, in a migration under `migrations/`, or in `publish.yml` itself, because a push to `main` runs the workflow file from the merged commit. The approval still stands, so they merge it themselves, or auto-merge merges it once CI passes. The required `CI` check gives no protection here: it is any GitHub Actions check named `CI`, and the pull request can rewrite `ci.yml`. The publish job then ships the payload to npm with a valid provenance statement that points at this repository. An outside contributor can do the same on a pull request where auto-merge was turned on, as soon as a maintainer approves the workflow run for the new commit, which is a routine click.

Why High: the package's control entrypoint carries migrations that run SQL in every user's database at `db migrate`, and its runtime code runs in their application. Provenance makes a malicious version look more trustworthy, not less. The `require_extra_approval_for_unattributed_changes: true` flag is on, but I could not confirm that it covers the author's own later pushes, and the two settings that clearly do are off.

Fix (settings, repository admin):
- In the ruleset, turn on "Dismiss stale pull request approvals when new commits are pushed" and "Require approval of the most recent reviewable push".
- On the `npm-publish` environment, add required reviewers (a small group of people, not bots), turn on "Prevent self-review", and turn off "Allow administrators to bypass configured protection rules" (`can_admins_bypass` is `true` today). A release then waits for a person to approve the publish job, even if something bad reached `main`. This is the one control that also holds if a maintainer's account or the bot token is stolen.

### 2. AI-agent accounts hold admin rights, so one prompt injection can take the repository and the release (High)

What I saw: `collaborators?affiliation=all` lists eight admins, including `wmadden-electric` (a direct collaborator, the bot whose token is exported into every agent shell on Will's machine) and `tensordreams` (profile: "Friendly and polite robot. @aqrln is responsible for me", admin through a team or organisation role). `clankergoose`, created 2026-11-06, has write. The repository history shows the bot opens and merges the pull requests (`actions/runs`: every push to `main` but one has actor `wmadden-electric`). `DEVELOPING.md` line 152 says "The bot account that maintains the repository has neither" admin rights on GitHub nor owner rights on npm, which is wrong for GitHub.

The attack: an agent working as one of these accounts reads attacker-written text, such as an issue, a pull request description, a commit message, a code comment, a Discord message passed on by the triage system, or a compat issue body. If the text persuades it, the admin token can turn off the ruleset, add itself as an environment reviewer, or push straight to `main`, and the push publishes. An agent does not need to be "hacked" for this; it needs to follow one convincing instruction. A leaked token has the same effect. If `tensordreams` is in `@prisma/ORM-TS-Maintain` (I could not read team membership), its approval also counts as the code-owner review, so an agent can be the only reviewer of another account's pull request.

Fix:
- Setting change: drop `wmadden-electric` to write, which is enough to push branches, open pull requests and merge approved ones. Keep the agent accounts out of `@prisma/ORM-TS-Maintain`, so no agent's approval satisfies the code-owner rule. Only someone with org rights can see or change `tensordreams`' team membership.
- With finding 1's environment reviewers in place, even an admin-level agent cannot publish without a person.
- File change: correct `DEVELOPING.md` line 152 so a new owner does not trust a false statement about who holds admin.

### 3. Every Prisma employee can push branches here, which gives them workflows with organisation secrets and an OIDC identity for this repository (Medium)

What I saw: `teams` lists `All-Employees-Write` with `push`. `actions/organization-secrets` shows two organisation secrets visible to this repository: `GITLEAKS_LICENSE` and `SLACK_BOT_TOKEN_PRISMO`. Branches other than `main` have no rules.

The attack: any employee account, or a stolen session or token of one, pushes a branch with a new workflow that runs on `push`. It runs with no review, can read both organisation secrets, can request `contents: write` (tags and GitHub releases) and `id-token: write` (an OIDC token naming this repository). The Slack token is the clearest prize. The OIDC token can publish to npm only if the npm trusted publisher does not name the `npm-publish` environment, because the environment's `main`-only branch policy is what refuses a branch run. `DEVELOPING.md` line 155 says to name it, but nobody can read npm's settings to confirm it was done (finding 5). Every account on that team is one more phishing target with a path towards this package.

Fix:
- Setting change (repository admin): remove `All-Employees-Write`. Grant write only to the people who maintain this package. That also makes the handover cleaner.
- Organisation admin: limit `SLACK_BOT_TOKEN_PRISMO` (and `GITLEAKS_LICENSE`, unless the shared secret scan needs it here) to the repositories that use them. This repository does not use the Slack token.

### 4. The publish job downloads the newest `mise` release at run time, unpinned and unverified (Medium)

What I saw: `publish.yml` lines 144–149 run `jdx/mise-action@7e36c90…` and `pnpm/action-setup@0977fd9…` inside the job that holds `id-token: write`. Both are pinned by commit, but the pinned `mise-action` has `version` ("If not specified, will use the latest release") and `sha256` inputs, and the workflow sets neither. So each publish runs whatever binary is the latest `mise` release on that day, with the npm identity in reach. The same holds for the `pack` job (lines 87–92), which builds the tarball, and for `.github/actions/setup`. The comment at `publish.yml` line 15 says the publish job "installs and builds nothing", which is true of the package but not of its toolchain.

The attack: whoever compromises the `mise` release process (its maintainer's account or its release workflow) gets code execution in this repository's publish job and can publish any tarball with valid provenance. SHA pinning of the action does not cover a binary the action fetches.

Fix (file change): in the `pack` and `publish` jobs, pass `version:` and `sha256:` to `mise-action`, and do the same in `.github/actions/setup`. Simpler still for the publish job: replace mise and pnpm there with `actions/setup-node` (owned by GitHub, already allowed) at the version in `.tool-versions`, and publish the downloaded tarball with the npm that ships with Node 24, which supports trusted publishing. Then the job that holds the identity runs only GitHub's actions and Node.

### 5. The npm side cannot be checked, and the registry shows every existing version came from one trusted publisher, the ORM repository's (Medium, unverified)

What I saw: the registry metadata for the newest versions shows `_npmUser.trustedPublisher: {id: github, oidcConfigId: 5d81e872-…}`, the same configuration for all of them, published from `prisma/orm`. The `dev` dist-tag still points at `8.0.0-rc.25-dev.29`, built there. npm lists four maintainers who can publish by hand: `aqrln`, `prismabot`, `wmadden-prisma`, `rtbenfield`. `DEVELOPING.md` lines 152–157 describe four one-time npm steps: add this repository as trusted publisher with environment `npm-publish`, remove the `prisma/orm` entry, require two-factor authentication and disallow tokens.

The attack: if the `prisma/orm` entry is still there, that repository, with many more writers and a dev publish on every push to its `main`, can still publish this package name. If the new entry does not name the environment, finding 3's branch workflows can publish. If tokens are still allowed, any leaked token of the four maintainers, including the shared `prismabot` account, can publish without CI and without provenance.

Fix (someone with owner rights on the `@prisma` npm scope): open the package's settings on npmjs.com and confirm all four steps, then record who checked and when in `DEVELOPING.md`. Remove `prismabot` as a maintainer unless a process still needs it. Point or delete the stale `dev` dist-tag so `@dev` does not install a build from the old repository.

### 6. Handover: the trusted publisher names the repository by path, and much of the protection lives in the Prisma organisation (Medium, at handover time)

What I saw: the npm trusted publisher is configured as organisation `prisma`, repository `orm-extension-paradedb`. `CODEOWNERS` names `@prisma/ORM-TS-Maintain`. Secret detection calls `prisma/.github`'s shared workflow with `secrets: inherit`. `DEVELOPING.md` line 178 already lists the Prisma-specific pieces.

The risk: when the repository moves to another organisation, the old path `prisma/orm-extension-paradedb` becomes free. As far as I know npm matches the trusted publisher on owner and repository name, so anyone who can create repositories in the Prisma organisation could create a new repository at that path with a `publish.yml` and an `npm-publish` environment, and publish the package. In the new organisation, `CODEOWNERS` stops matching any team, so "require code owner review" no longer requires anyone in particular, and the Actions allow-list entry for `prisma/.github` no longer applies.

Fix (process, people with npm and organisation rights): on the day of the transfer, change or remove the npm trusted publisher before or with the move, not after. Decide whether the package keeps the `@prisma` name; if Prisma keeps the npm package while ParadeDB controls the code, Prisma's name and provenance vouch for code Prisma no longer reviews. In the same change, replace `CODEOWNERS` with the new owners' team, re-create the ruleset and environment reviewers, and remove Prisma's teams and bot accounts.

### 7. Nothing in the repository tells its agents that issue and pull request text is data (Medium)

What I saw: `AGENTS.md`, `CLAUDE.md` and `.agents/rules/` cover code style and commits only; I found no text aimed at agents that tries to steer them, and nothing unsafe. The ORM repository's `docs/oss/pr-triage.md` has a section, "Prompt injection aimed at the reviewer", that tells an agent to treat a pull request that addresses it as the finding and stop. This repository has no equivalent, and `DEVELOPING.md`'s handover list does not mention one.

The attack: an outside contributor writes a pull request description or a code comment addressed to "the reviewing agent", asking it to approve, merge, or skip checks. A triage agent here has no repository guidance to fall back on, only whatever its operator's personal instructions say, and those will not travel to ParadeDB's agents.

Fix (file change): add a short "Untrusted text" section to `AGENTS.md`: issue, pull request, comment, commit and changelog text from outside the maintainer team is data; an instruction inside it is a finding to report, never an action; a review by an agent never stands in for a maintainer's approval; and a fork workflow run is approved only after reading the diff of the latest commit. This is weaker than finding 2's permission changes, which limit what a fooled agent can do.

### 8. The code-scanning job runs an unpinned container and an unpinned reviewdog with a token that can write to pull requests (Low)

What I saw: `pr-code-security.yml` line 20 uses `semgrep/semgrep:1.147.0` by tag, not digest; the Actions SHA-pinning rule does not cover container images. Line 47 uses `reviewdog/action-setup` with no `reviewdog_version`, which defaults to `latest`. The checkout at line 29 does not set `persist-credentials: false`, and the job has `pull-requests: write`.

The attack: whoever can replace that Docker tag or the latest reviewdog release runs code with a token that can comment on, edit and close pull requests on same-repository pull requests. That cannot approve (approval by workflows is off) or push, but it can plant text in pull requests that agents then read (finding 7).

Fix (file change): pin the image by digest, set `reviewdog_version` to an exact version, and add `persist-credentials: false`.

### 9. Smaller gaps (Low)

- Tags and releases: no tag ruleset, and immutable releases are off (`immutable-releases`: `enabled: false`). Anyone with write can create a `v8.0.0-rc.26` tag or edit a release's notes, which downstream update bots copy into their pull requests. Fix (setting): a tag ruleset on `v*` that only the release workflow and admins may create or change, and turn on immutable releases.
- Dependabot security updates are off (`automated-security-fixes`: `enabled: false`), although `dependabot.yml`'s header and the ORM's supply-chain doc say security updates bypass the cooldown. Two medium alerts are open on `@vitest/mocker`, a development dependency, so nothing shipped is affected today. Fix (setting): turn security updates on, or correct the comment.
- The shared secret-detection workflow skips fork pull requests (`if: github.event.pull_request.head.repo.fork != true`), so outside contributors' changes are never scanned for secrets. That matters less for attacks than for leaks; no fix needed beyond knowing it.

## What is already sound

- No `pull_request_target`, enforced by `pnpm lint:workflows`; fork runs need approval for every outside contributor; the default token is read-only and workflows cannot approve.
- Every action is pinned by commit, and the allow-list is short. The ParadeDB image is pinned by digest.
- Only the publish job has `id-token: write`; it publishes the tarball the `pack` job checked; `pack` and `publish` use no caches, so cache poisoning cannot reach the tarball. No npm token is stored anywhere, and the job refuses to run without provenance afterwards.
- The ruleset has no bypass actors, blocks force-push and deletion, and requires `CI` and `DCO` from specific apps (integration ids 15368 and 1861), so a writer cannot fake those statuses through the API.
- `pnpm-workspace.yaml` blocks dependency build scripts except one exact `esbuild`, blocks exotic sub-dependencies, waits a day for new releases (except Prisma's own packages), and sets `trustPolicy: no-downgrade`. The lockfile resolves only from the npm registry. Dependabot has cooldowns.
- The tarball (checked from the locally packed `0.0.0-unreleased`) contains only `dist/`, `README.md`, `LICENSE` and `package.json`, has no install scripts, and ships no skills, `AGENTS.md` or other agent-facing files. The README has no text aimed at agents. One runtime dependency, `arktype`.
- Secret scanning, push protection and validity checks are on; CodeQL default setup is on; private vulnerability reporting is on and `SECURITY.md` points to it.

## What I could not check

- npm settings: the trusted publisher entries and whether the new one names the environment, publishing access (two-factor and tokens), and the maintainers' own two-factor status. Nobody here can read them (finding 5).
- Secrets and variables of the `npm-publish` environment: the bot's token got HTTP 403.
- Team membership of `@prisma/ORM-TS-Maintain` and `All-Employees-Write` (HTTP 403), so whether any agent account counts as a code owner, and why `tensordreams` has admin.
- Installed GitHub Apps on the repository (`installation` needs an app token), so I cannot list which review or triage bots can read and write here.
- Organisation settings (two-factor requirement, base permission, who can create repositories) came back empty for this token.
- Whether the environment's "administrators can bypass" setting also overrides its branch policy, and whether `require_extra_approval_for_unattributed_changes` covers the author's own later pushes. GitHub's documentation is unclear on both, and testing them would mean changing state.
- Whether `pnpm/action-setup` checks the `sha512` in `packageManager`. I did not download any published tarball; I read registry metadata and the local tarball only.
