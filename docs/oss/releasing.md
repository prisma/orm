# Releasing

This page is for maintainers. It says who can publish Prisma ORM, how a release is published and then promoted to `latest`, and how to cut one. What users are promised is in the [published versioning and support policy](https://www.prisma.io/docs/versioning-and-support), which [Versions and support](./versioning.md) summarises; the reasons behind the version numbers are in [ADR 330](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md).

## Who can publish

- **Only maintainers.** Pushing to `main` and merging a release pull request are restricted to the [maintainer team](./governance.md).
- **Only the [`Publish to npm`](../../.github/workflows/publish.yml) workflow publishes, and only from `main`.** It uses [npm trusted publishing](https://docs.npmjs.com/generating-provenance-statements), so publishing needs no npm token. Every published package carries a provenance attestation that ties it to this repository and to the workflow run that built it.
- **Only a run of the same workflow with `promote-version` set moves the `latest` tag, and only from `main`.** It also signs in to npm through trusted publishing, so it needs no npm token either. Trusted publishing allows a workflow to move a package's dist-tags only when the package's trusted publisher has "Allow npm dist-tag" ticked, so every package this repository publishes has it ticked on its `publish.yml` trusted publisher. No npm token is stored anywhere for the Prisma 8 workflows. (The repository secret `PRISMABOT_NPM_TOKEN` exists for the `v7` branch, which publishes Prisma 7's `prisma` package; nothing on `main` uses it.) The one other way `latest` moves is a package's first publish, which the npm registry always puts under `latest`; see [Promoting a release to `latest`](#promoting-a-release-to-latest).

## The root version decides what is published

The `version` field of the root [`package.json`](../../package.json) is the **root version**. It names the release that a commit belongs to, and it is the only place the release is written down. There is no workflow input that overrides it and no separate release file. The workflow reads the npm registry for two smaller things only: the number of the next development build, for which it also counts the git tags of earlier ones, and which versions of each package are already published.

| Stage | Root version |
| --- | --- |
| Until release 8.0 | `8.0.0-rc.N` |
| Release 8.0 | `8.0.1` |
| Any later release, such as 8.3 | `8.3.0` |

Two other places a version could live were rejected:

- **The newest version on the npm registry.** A removed version, a tag someone moved by hand, or a slow registry would silently change what the next build calls itself.
- **A separate file, such as `versions.json`.** Tools that read only `package.json` would disagree with it.

## The release plan

From the root version and each package's declared level, one function, `planRelease` in [`packages/0-shared/publish-surface/src/release-plan.ts`](../../packages/0-shared/publish-surface/src/release-plan.ts), computes for every published package:

- its version,
- the range it puts on each other package of ours that it needs,
- the npm tag it is published under.

Each package's level is declared in [`levels.ts`](../../packages/0-shared/publish-surface/src/levels.ts). [Changing a package's level](#changing-a-packages-level) says what else a change to it needs.

```bash
node scripts/print-release-plan.ts            # the plan for the current root version
node scripts/print-release-plan.ts 8.1.0      # the plan for another root version
```

The command reads the workspace and writes nothing. Its option `--ever-ga <name,...>` names the packages that have already had a GA version, which decides the tag of a version below GA. The publish workflow works that list out from the npm registry: a package has had a GA version if a plain version, with no suffix, is published there. `0.x` versions do not count. [`scripts/fixtures/release-plan/`](../../scripts/fixtures/release-plan/) holds the expected output for the current root version, for `8.0.1` and for `8.1.0`, and `pnpm test:scripts` compares the real output with them.

[`scripts/set-version.ts`](../../scripts/set-version.ts) writes the plan into the `package.json` files. Nobody writes a version or a range between our packages by hand. A release pull request commits the versions it writes, and from release 8.0 on so does a pull request that [changes a level](#changing-a-packages-level). The publish workflow runs it again before publishing and stops if any package's version would change, so the versions in the `package.json` files at a release's tag are the ones on the registry. The `API compatibility` job relies on that.

Two things about the plan are worth knowing:

- **Until release 8.0 it gives every package the same `8.0.0-rc.N`,** and each package lists the others at that exact version.
- **The plan refuses what [ADR 330](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md) forbids:** a root version of `8.0.0`, a GA package that depends on one of ours below GA, a level that goes down within a minor, and a GA package that goes below GA within a major. From release 8.0 on, it finds a level that goes down and a GA package that goes below GA by comparing each package's level in `levels.ts` with its current version in its `package.json`. For example, with the root version at `8.1.0`, moving a package whose `package.json` says `8.1.0-rc.0` to `ea` is refused.

## Changing a package's level

A level change edits these files in one pull request, and the published policy in a pull request to prisma/web:

| File | What to change |
| --- | --- |
| [`levels.ts`](../../packages/0-shared/publish-surface/src/levels.ts) | The package's entry. |
| The package's README | The level and the install commands. `pnpm lint:docs` checks them against `levels.ts`. |
| [`versioning.md`](./versioning.md#which-packages-are-at-which-level) | The table "Which packages are at which level". |
| The published policy, [`apps/docs/content/docs/(index)/versioning-and-support.mdx`](https://github.com/prisma/web/blob/main/apps/docs/content/docs/%28index%29/versioning-and-support.mdx) in prisma/web | In a pull request to prisma/web, everything on the page that names the package's level: its level table, the sentence above the table that names the release it describes, and any example or sentence that uses the package. Merge it when the release is promoted to `latest`. |
| The extension directory's registry, [`packages/ui/src/data/extensions/official.json`](https://github.com/prisma/web/blob/main/packages/ui/src/data/extensions/official.json) in prisma/web | In the same pull request to prisma/web, the `level` of the package's entry, if the directory lists the package. (The entries have `level` once prisma/web#8969 merges, on the day release 8.0 is published. Until then, make the change on that pull request's branch, so that it does not merge with an out-of-date level.) Then run `node apps/docs/scripts/generate-extensions-catalog.mjs`, which rewrites the docs tables made from the registry. |
| The root [`README.md`](../../README.md) | "Supported databases" or "For extension authors". |
| `packages/0-shared/publish-surface/test/levels.test.ts` | The level it pins for the package. |
| `packages/0-shared/publish-surface/test/release-plan-packages.test.ts` | The expected versions and ranges `AT_8_0_1` and `AT_8_1_0`, which it computes from the real levels. |

A GA package may depend only on packages of ours that are GA. So raising the MySQL facade, `@prisma/orm-mysql`, to GA means raising `@prisma/orm-target-mysql` to GA in the same pull request. In the same way, lowering a package means lowering every package that depends on it and is above its new level. If one of those is GA, that is possible only before release 8.0, because a GA package never goes down within Prisma 8. The plan refuses a change that breaks this rule, and names both packages.

### Until release 8.0

A level can go up or down in any pull request. Every package is `8.0.0-rc.N` whatever its level, and the plan does not compare levels with versions. The pull request also writes the expected plan tables again, which `pnpm test:scripts` compares with the plan:

```bash
node scripts/print-release-plan.ts 8.0.1 > scripts/fixtures/release-plan/8.0.1.txt
node scripts/print-release-plan.ts 8.1.0 > scripts/fixtures/release-plan/8.1.0.txt
node scripts/print-release-plan.ts | sed "s/$(node -p 'require("./package.json").version')/<root>/g" > scripts/fixtures/release-plan/root.txt
```

### From release 8.0 on

A package's version follows from its level, so the pull request also writes the versions again and commits them:

```bash
node scripts/set-version.ts "$(node -p 'require("./package.json").version')"
pnpm install --lockfile-only
```

Without this, CI fails: `pnpm test:scripts` compares the committed `package.json` of every published package, its version and its ranges on our packages, with what the release plan gives for the root version. Until step 9 of [release 8.0](#procedure-release-80) removes the expected plan tables, also write `8.0.1.txt` and `8.1.0.txt` again, as above.

The direction of the change decides when it can be made:

- **Up: at any time.** Say the root version is `8.1.0` and a package at `8.1.0-ea.0` goes to GA. The `set-version.ts` run gives it `8.1.0`. No release publishes that version, because a release publishes only when the root version changes. The next release publishes the package at its new level, as `8.2.0`. Until then, its README and the pages above show the new level, while npm still has the old one.

  A raise cannot be taken back within the current minor, even before any release publishes it, because the plan compares levels with the committed `package.json` files, not with npm. A raise to GA cannot be taken back at all within Prisma 8, so be as sure of it as of the levels at release 8.0.
- **Down, for a package below GA: only in a release pull request.** The plan refuses a level below the package's current version within one minor, and only a release pull request moves to a new minor. When you cut the release, as [Procedure: a release after release 8.0](#procedure-a-release-after-release-80) describes, ask the `publish-npm-version` skill to lower the level. In step 3 of the skill, it changes the files above before it runs `pnpm bump-version`, and the bump gives the package the first version of the new minor at the lower level, such as `8.2.0-ea.0`.

  Say in the release notes that the package is now at a lower level. Its users edit their `package.json` entry for it at every new minor, as for any package below GA, and expect to write the old level's suffix, `~8.2.0-rc.0`. That range would not accept `8.2.0-ea.0`, which sorts below it, so the notes give the new entry, `~8.2.0-ea.0`.
- **Down, for a GA package: never** within Prisma 8.

**Do not publish under `beta` while a raised level waits for its release.** A `beta` run publishes every package version that is not on npm yet, so it would publish the GA `8.1.0` of the example above a release early. A user's `~8.1.0-ea.0` accepts `8.1.0`, so the `beta` tag does not keep it from users. A manual run under `next` would publish it too, but [Publishing again](#publishing-again-or-under-beta) runs one only to finish a release, before anything else merges to `main`, so no raised level can be waiting then.

To see whether a level has changed since the last release, run:

```bash
git diff "v$(node -p 'require("./package.json").version')" -- packages/0-shared/publish-surface/src/levels.ts
```

## Versions inside the repository

Published packages get their versions from the release plan. Everything else carries the root version: the private `@internal/*` packages, the examples, the apps and the root itself. `set-version.ts` writes both.

Some published code contains a version number: the `prisma orm` commands report one, and so do the three places below. In all of them the number comes from an `@internal/*` package, so it is the root version, and not the version of the published package the code ships in. None of the three below is compared with a package's version:

- **`contractFromJson`,** the function that checks a `contract.json`, marks a contract it has checked with a key that contains the version. The mark is used inside one running process only.
- **The MongoDB driver** sends the version to the server when it connects, as `driverInfo`. It appears in the server's logs.
- **The Supabase extension** writes its version into every `contract.json` that uses it. It was the root version before packages had versions of their own, and it stays the root version so that existing contracts keep the form they have.

The `prisma-8` agent skill ships inside the five packages that applications import from: `@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo`. The copy in this repository is marked with the root version. The copy inside each published package is marked with that package's version, so a user can compare the skill they have with the packages they installed.

## What the publish workflow does

The workflow runs on every push to `main`.

1. **It always publishes a development build** under the npm tag `dev`. Every package of a development build has one version, whatever its level: the version of the upcoming release followed by `-dev.N`.

   | Root version | Development builds |
   | --- | --- |
   | any `8.0.0-rc.<number>` | `8.0.1-dev.N` |
   | `8.0.1` | `8.1.0-dev.N` |
   | `8.1.0` | `8.2.0-dev.N` |

   `N` counts the builds towards one upcoming release, from 1. Each package names the others at that exact version. No range a user writes for a release accepts such a build: a range on a plain version accepts no pre-release, and `dev` sorts before `ea`, `preview` and `rc`, so `8.1.0-dev.N` sorts below every version of release 8.1.

   Development builds published before this numbering, such as `8.0.0-rc.25-dev.3`, are the exception. They sort above later release candidates, so a range such as `^8.0.0-rc.25` still accepts them until the user moves to release 8.0. Step 8 of [release 8.0](#procedure-release-80) deprecates them.
2. **When the push changed the root version, it first publishes the release:** each package at the version the release plan gives, under the tag `next` where the plan gives `latest`, and a GitHub Release whose text is the committed release notes, not marked as the repository's Latest release. It then tells prisma/prisma-cli that the release is out, and publishes the development build of the same commit, so that `dev` is never older than the newest release.

So merging a release pull request is what publishes a release. It does not move `latest`: that is a separate step, [Promoting a release to `latest`](#promoting-a-release-to-latest).

Before it publishes, the workflow runs these checks:

- **Conformance** ([`pnpm check:conformance`](../../scripts/check-conformance.mjs)).
- **Dependencies** ([`pnpm check:publish-deps`](../../scripts/check-publish-deps.mjs)). It fails if a packed `package.json` still contains a `workspace:` or `catalog:` entry, if a range on one of our packages differs from the release plan, or if one of our packages is listed as an ordinary dependency of another.
- **Release notes** ([`pnpm check:release-notes`](../../scripts/check-release-notes.mjs)). A release must have a committed [`docs/releases/v<version>.md`](../releases/README.md), which becomes the text of the GitHub Release. Nothing generates notes when the file is missing. The same check runs on a release pull request, so a missing file is caught at review.
- **Upgrade instructions** ([`pnpm check:upgrade-coverage`](../../scripts/check-upgrade-coverage.mjs)). A pull request that changes what users or extension authors must do carries its own upgrade fragment. A release must have its assembled upgrade guides and no pending fragments left. Development builds may have pending fragments. See the [upgrade instruction lifecycle](../../upgrade-instructions/README.md).
- **Committed versions,** for a release only. It runs `set-version.ts` for the root version and stops if any package's version would change, as [The release plan](#the-release-plan) describes.

### npm tags

| Tag | What is published under it |
| --- | --- |
| `latest` | The newest release promoted to `latest`. Until release 8.0, the newest `8.0.0-rc.N` promoted to it. From release 8.0, what the release plan gives; see [Versions and support](./versioning.md#installing-a-version-that-is-not-the-newest-stable-one). Only a promotion run of `Publish to npm`, with `promote-version` set, moves it, apart from a package's first publish (see [Promoting a release to `latest`](#promoting-a-release-to-latest)). |
| `next` | The newest published release of every package the release plan puts under `latest`, from the moment it is published. After the release is promoted to `latest`, `next` stays on it, beside `latest`, until the next release. The prisma CLI's publish-then-promote change (prisma/prisma-cli#421) has its version-follow read this tag before `latest`. |
| `ea`, `preview`, `rc` | From release 8.0, a version below GA of a package that has already had a GA version. |
| `dev` | The development build of every push to `main`. |
| `beta` | Nothing by default. A maintainer can publish a build under it by hand; see [Publishing again](#publishing-again-or-under-beta). |

The old `pr` tag is no longer used. A pull request's preview is published to [pkg.pr.new](https://pkg.pr.new) by [`preview-publish.yml`](../../.github/workflows/preview-publish.yml).

The `prisma` command-line tool is not published from this repository. It comes from [prisma/prisma-cli](https://github.com/prisma/prisma-cli). Composer and the CLI each have their own publish-then-promote change: prisma/composer#473 and prisma/prisma-cli#421.

## Promoting a release to `latest`

Prisma ORM, Composer and the `prisma` CLI are released separately, and each version works only with the matching versions of the other two. Anyone who installs our packages by their bare names gets the versions `latest` names: for example a user who adds an extension by hand, or `prisma orm init` installing a database package that is not ours. If a release moved `latest` as it was published, those installs would get a mismatched set until all three products were out, which takes hours. `prisma orm init` itself does not depend on `latest` for our packages: it installs `prisma` at the version running it, and our database package and platform packages at the versions released with that `prisma`'s toolchain. So a release is published under `next`, and `latest` moves in a separate step, by hand, once all three are released and checked together. This page calls that step promoting a release to `latest`. It has nothing to do with a package or a function moving up a maturity level, which [ADR 330](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md) calls a promotion.

**Promote the three to `latest` back to back, in this order, once the three released versions have passed the end-to-end check together:** Prisma ORM, then Composer, then the `prisma` CLI. Composer and the CLI each have their own publish-then-promote change, prisma/composer#473 and prisma/prisma-cli#421. The CLI goes last because it is what a user runs, and the packages a user then installs by their bare names should already be at `latest` when it is. Between the first and the last of the three, such an install can still get a mismatched set, so keep that gap to minutes.

The [`Publish to npm`](../../.github/workflows/publish.yml) workflow is also this repository's step. Run it by hand with `promote-version` set to the root version of the release, such as `8.0.0-rc.26`, and it publishes nothing: it moves `latest` instead. Its `dry-run` switch is on by default, and its `allow-downgrade` switch is off. A promotion has three jobs:

- **Check** can only read the repository and cannot sign in to npm. It checks out the release's tag, `v<version>`, as data only, and confirms that the tag's commit is on `main`. It then runs [`scripts/promote-release.ts`](../../scripts/promote-release.ts) from the branch the workflow runs on, not from the tag, so a fix to the script applies to every release. The script reads each package's version from the manifests at the tag, works out the tag the release gave it from its level and from the GA versions published before it, and checks that every package is on npm at its version. If any is missing, it stops and nothing moves. It also stops if a move would take `latest` back to an older release, unless `allow-downgrade` is on. It prints each package and where its `latest` would move. A dry run ends here, and may run from any branch, so a change to the workflow or its script can be tried before it merges.
- **Promote** runs only from `main` and only when `dry-run` is off, in the `npm-promote` environment. It is the only promotion job that can sign in to npm, through trusted publishing, and it has no permissions on the repository and checks out nothing. It checks each package name and version it received from the check job, checks again that each version is on npm, and then checks that npm lets it move tags on every package, by adding and removing a throwaway tag named for the run, `promote-check-<run id>-<attempt>`, on the release's version. A tag new to the run means its add is a real write, and no tag anyone else uses is touched. If npm refuses any of them, it names them all and stops, and nothing moves. So promoting the release that `latest` already names checks every package's permission and changes nothing else. Otherwise it moves `latest` for every package not already there. A package the release put under its level's tag, such as `preview`, was published there and is left alone. If a move fails part-way, the job says which packages moved; running the workflow again moves the rest.
- **Mark Latest** then marks the release's GitHub Release as the repository's Latest release, which the publish leaves unmarked. GitHub does not let a pre-release be Latest, so this applies only to stable releases, from release 8.0 on; a release candidate is left as it is.

The `npm-promote` environment accepts runs from `main` only and has a required reviewer, so a real promotion waits until a maintainer approves the run. The person who starts the run may approve it, so the approval is a deliberate pause before tags move, not a second person's check. A repository admin sets both under the repository's Settings, Environments. A dry run does not use the environment.

1. **Run the workflow with `promote-version` set and `dry-run` on,** the default. Its log lists each package and where its `latest` would move.
2. **Run it again from `main` with `dry-run` off,** and approve the run when GitHub asks.

**If the promotion says npm refused a tag change,** nothing has moved. What to do depends on npm's message for each package:

- **"This trusted publisher cannot manage dist-tags"**: the package's trusted publisher does not have "Allow npm dist-tag" ticked. Tick it, as below, and run the promotion again.
- **Anything else, such as a network error**: run the promotion again.

To tick "Allow npm dist-tag" for a package, a package maintainer:

1. Opens the package's settings on npmjs.com, `https://www.npmjs.com/package/<name>/access`.
2. Under Trusted Publisher, ticks "Allow npm dist-tag" on the `publish.yml` configuration.

The `npm trust` command cannot set this permission, so it is set on the website. A new package needs it once: when you add a package to this repository, tick the box as soon as its `publish.yml` trusted publisher exists. Until then, every promotion that includes the package stops before moving anything.

The box applies to every job in `publish.yml`, not only to the promotion jobs; [Supply chain](./supply-chain.md#promotion-to-latest-through-trusted-publishing) says why that adds little.

**To roll `latest` back** to an earlier release, for example after a release turns out to be broken, promote the earlier release's version to `latest` with `allow-downgrade` on. Its tag must still be on `main`, as every release's is.

**A package's first publish sets its `latest`.** This is the npm registry's behaviour: the first version a package ever gets is put under `latest`, whatever tag the publish names. A new package is first published as a development build, by the push that adds it to `main`, so its `latest` is that build until the next promotion to `latest` moves it, as for any other package.

## Procedure: cut the next release candidate

This is the procedure until release 8.0. Each release candidate is one pull request.

1. **Run the [`publish-npm-version`](../../skills-contrib/publish-npm-version/SKILL.md) skill.** It makes a fresh worktree from `origin/main`, runs `pnpm bump-version`, which raises `8.0.0-rc.N` to the next number, and opens a pull request in your name. The pull request has to be yours, and not a workflow's, because CI does not run on a pull request that a workflow opens.
2. **Let the skill assemble the upgrade guides and draft the release notes.** It gathers the pending upgrade fragments into the application and extension guides and archives the fragments. It then runs the [`draft-release-notes`](../../skills-contrib/draft-release-notes/SKILL.md) skill, which writes `docs/releases/v<version>.md` and the matching `CHANGELOG.md` entry.
3. **Review the guides and the notes, and merge.** If new upgrade fragments arrive before the merge, refresh the guides first. The merge publishes the release under `next`, creates the GitHub Release, marked as a pre-release, and publishes the matching development build.
4. **Promote it to `latest`** once Composer and the `prisma` CLI that go with it are released, as [Promoting a release to `latest`](#promoting-a-release-to-latest) describes.

If the publish fails part-way, run it again with `dist-tag=next`, as [Publishing again](#publishing-again-or-under-beta) describes, before anything else merges to `main`. A package that is already on the registry at its version is left alone. Do not move to another version number.

## Procedure: a release after release 8.0

From release 8.1 on, a release is one pull request.

1. **Run the [`publish-npm-version`](../../skills-contrib/publish-npm-version/SKILL.md) skill.** It makes a fresh worktree from `origin/main`, runs `pnpm bump-version`, which raises the minor, from `8.0.1` to `8.1.0`, and opens a pull request in your name. It has to be yours, and not a workflow's, because CI does not run on a pull request that a workflow opens. The packages are published at patch 0. If the release lowers a package's level, tell the skill so when you start it; [Changing a package's level](#changing-a-packages-level) says why only a release can do that.
2. **Save samples if the release stores something new.** Save when this command prints anything: `git diff --stat v<last release> -- test/integration/scripts/stored-samples 'packages/3-targets/*1-target/migrations/*'`. It shows the sample projects, which every pull request that stores something new extends, and the migrations of Prisma's own tables. To save them, once the versions are set, run `pnpm build` and then `node test/integration/scripts/save-stored-samples.ts`, and commit the new folder. CI has every later release read these [samples](../../test/integration/test/fixtures/cli/cli-e2e-test-app/fixtures/stored-by-release/README.md).
3. **Let the skill assemble the upgrade guides and draft the release notes.** It gathers the pending upgrade fragments into the guide for application authors and the guide for extension authors, and writes `docs/releases/v<version>.md`, where `<version>` is the root version. When a release has no fragments, the skill still writes both guides, each with an empty list of changes. The upgrade flow that users' agents follow reads its steps from the guide folders, so every release needs one.
4. **Review the guides and the notes, and merge.** If new upgrade fragments arrive before the merge, refresh the guides first. The merge publishes the release under `next` and creates the git tag and the GitHub Release, both `v<version>`.
5. **If the release saved samples, check them against the published packages.** On the merged commit, after `pnpm build`, run `node test/integration/scripts/save-stored-samples.ts --compare published`. If it lists a file that differs, replace the release's folder with what the published packages wrote, in `wip/published-stored-samples/samples`.
6. **Promote it to `latest`** once Composer and the `prisma` CLI that go with it are released, as [Promoting a release to `latest`](#promoting-a-release-to-latest) describes.
7. **If the publish fails part-way, run it again,** as [Publishing again](#publishing-again-or-under-beta) describes. A package that is already on npm at its version is left alone. Do it before anything else merges to `main`: the run publishes from the newest commit of `main`, so a later change would go out in the packages that were still missing. Do not move to another version number.

Anything on `main` can be released at any time. A fix therefore ships in the next release, which is cut early when the fix cannot wait. The scripts publish no fix to one package alone and no release from a branch other than `main`. If `main` can no longer be released at any time, that is the moment to add such scripts.

## Procedure: release 8.0

Release 8.0 is cut once. It differs from every other release in three ways:

- **It is published as `8.0.1`, and no package is ever `8.0.0`.** The packages that are not finished get a version such as `8.0.1-ea.0`. With `8.0.0-ea.0` they would sort below the `8.0.0-rc.N` versions already on npm, and package managers would keep installing an old release candidate. All packages of a release share its first two numbers and its starting patch, so the finished ones are `8.0.1` too. [ADR 330](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md#release-80-starts-at-patch-1) has the details.
- **The packages stop sharing one version.** Each gets the version of its maturity level: `8.0.1` for a package that is Generally Available (GA), and `8.0.1-ea.0` for one at Early Access. [The published policy](https://www.prisma.io/docs/versioning-and-support#maturity-levels) says what the levels mean.
- **An update does not get a user there.** Until release 8.0, users are told to list every Prisma package at one exact version, such as `8.0.0-rc.25`. An exact entry in `package.json` never moves. A user whose entries have a caret, which is what npm writes, is worse off: an update moves the GA packages to `8.0.1` and leaves an Early Access package on its release candidate, because `^8.0.0-rc.25` does not accept `8.0.1-ea.0`. So every user edits their entries by hand, once, and the release notes tell them what to write.

Do the steps in this order.

**Before the release pull request**

1. **Check what will be published.** Run `node scripts/print-release-plan.ts 8.0.1`. It prints a table with one row per package: its level, its version, its npm tag, and the ranges it writes on our other packages. That table is what the release publishes. No package has had a GA version yet, so the command needs no `--ever-ga` option.
2. **Be sure of every level, because GA cannot be taken back.** A package published as GA stays GA for all of Prisma 8: the release plan refuses to lower it. The levels in `levels.ts` are the ones decided so far. If the maintainers decide that one is wrong, change it in a pull request of its own, as [Changing a package's level](#changing-a-packages-level) describes, and merge that first. Then run step 1 again.
3. **`@prisma/orm-extension-paradedb` is not in the table of step 1,** because it is no longer published from this repository.

**The release pull request**

4. **Run the [`publish-npm-version`](../../skills-contrib/publish-npm-version/SKILL.md) skill.** Its steps 1 and 3 say what is different for release 8.0: the target version is `8.0.1`, set by hand, and `node scripts/set-version.ts 8.0.1` replaces `pnpm bump-version`, which from `8.0.0-rc.N` can only raise the release-candidate number. The rest of the skill is unchanged. It assembles both upgrade guides for the step from the last release candidate to release 8.0, drafts `docs/releases/v8.0.1.md`, and opens the pull request in your name.
   Once the versions are set, run `pnpm build` and then `node test/integration/scripts/save-stored-samples.ts`, and commit what it writes. It saves a [sample of every file and database record](../../test/integration/test/fixtures/cli/cli-e2e-test-app/fixtures/stored-by-release/README.md) the release writes, for PostgreSQL and MongoDB, which CI then has every later release read. If the pull request takes in more code afterwards, build again and run the script with `--compare build`. When it lists a file that differs, delete the release's folder and run the script without the option before the merge.
5. **Put the new `package.json` entries in the release notes, for every user.** An application lists the package for its database, its extensions, and the platform packages its database package is built from: `@prisma/orm-framework`, `@prisma/orm-toolchain`, a family package and a target package. [Versions and support](./versioning.md#what-an-application-writes) shows the full set. The notes say what each entry becomes, using each package's real level from the table of step 1; the levels in the examples below are today's:
   - with a GA database, a caret on every GA package: `"@prisma/orm-postgres": "^8.0.1"`;
   - with a database at Early Access, a tilde on every entry: `"@prisma/orm-mysql": "~8.0.1-ea.0"` for the Early Access packages and `"@prisma/orm-framework": "~8.0.1"` for the GA ones, as [Versions and support](./versioning.md#a-new-minor-below-ga) explains;
   - an Early Access extension in an application with a GA database gets a tilde, `"@prisma/orm-extension-supabase": "~8.0.1-ea.0"`, and the other entries get carets, such as `^8.0.1`;

   Name the packages that are at Early Access. The notes are where every user learns this. The message of step 8 reaches fewer: npm and pnpm print it, and in our trials Yarn and Bun printed nothing.
6. **Rewrite the pages that say Prisma 8 is a release candidate.** Search the repository for `release candidate`, `8.0.0-rc`, `8.0.0 final`, `until release 8.0` and `from release 8.0`, ignoring case, and correct every page a user or a contributor reads. Leave these as they are: the old release notes under `docs/releases/`, `CHANGELOG.md`, the upgrade guides under `skills/prisma-8/upgrading/`, the decision records, and this page, which step 9 deals with. The pages below are the main ones; the search finds more, among them the references of the `prisma-8` skill, which ship inside the packages.

   | File | What to change |
   | --- | --- |
   | [`README.md`](../../README.md) | Remove the "Prisma 8 is a release candidate" note. Under "Supported databases" and "For extension authors", say what each level is now, not what it will be "from release 8.0". |
   | [`docs/oss/versioning.md`](./versioning.md) | Remove the section "Until release 8.0" and the link to it under "Supported versions". Rewrite every "until release 8.0" and "from release 8.0" as what is true now. Keep the headings that other pages link to. |
   | The published policy, [`apps/docs/content/docs/(index)/versioning-and-support.mdx`](https://github.com/prisma/web/blob/main/apps/docs/content/docs/%28index%29/versioning-and-support.mdx) in prisma/web | In a pull request to prisma/web, remove or rewrite everything on the page that says Prisma ORM 8 is a release candidate or that 8.0 is not out, among them the "Not in effect yet" note, the support table and the last paragraph on `8.0.0-rc.N` versions; check the level table against `levels.ts`. Merge it when release 8.0 is promoted to `latest`, so the policy never says 8.0 is unreleased after a plain install gets it. |
   | [`SECURITY.md`](../../SECURITY.md) | Rewrite "Supported versions": remove the release-candidate paragraphs and state what [Versions and support](./versioning.md#supported-versions) states. |
   | [`CONTRIBUTING.md`](../../CONTRIBUTING.md) | Rewrite "Status — please read first" and the later mention of the release-candidate line. |
   | [`docs/oss/governance.md`](./governance.md) | Remove or rewrite "Release-candidate status". |
   | [`.github/ISSUE_TEMPLATE/bug_report.yml`](../../.github/ISSUE_TEMPLATE/bug_report.yml) | It asks for "the latest release candidate", mentions "`8.0.0` final", and its example version is `8.0.0-rc.1`. |
   | The README of every package under `packages/9-public/@prisma/` | The note at the top says how the package is published "until release 8.0". The five database packages also give the install rule for release candidates. |
   | The [pull request template](../../.github/PULL_REQUEST_TEMPLATE.md), with `KINDS` in [`.github/workflows/scripts/kind-of-change.mjs`](../../.github/workflows/scripts/kind-of-change.mjs) | The **Breaking change** box says it is allowed "before release 8.0". Rewrite it as allowed only in a new major version or to something below GA. Change the script and the template together; a test checks they match. |
   | The [`contrib-pr`](../../skills-contrib/contrib-pr/SKILL.md) skill | Its list of kinds says a breaking change is allowed "before release 8.0". Rewrite it as the template now says. |
   | [`docs/releases/README.md`](../releases/README.md) | Its section list and "Kinds of change" say what is allowed "before release 8.0" and "from release 8.0". Rewrite them as what is true now. |
   | The [`publish-npm-version`](../../skills-contrib/publish-npm-version/SKILL.md) and [`draft-release-notes`](../../skills-contrib/draft-release-notes/SKILL.md) skills | Their introductions describe release candidates only. Say that a release is now a minor of Prisma 8. |

7. **Do a dry run, then merge.**
   1. Commit and push the edits of steps 5 and 6, so that the branch on GitHub is what will be merged.
   2. Run the `Publish to npm` workflow by hand on the release branch with its inputs left as they are: `dist-tag` is `next` and `dry-run` is on. It publishes nothing.
   3. In its log, the step that sets the versions lists every package with its version. The publish step prints the tag, `next`, once at its start, and prints a package's own tag only when it is a different one. Check that the versions are those of the table from step 1, and that no package shows a tag of its own: every tag in that table is `latest`, which a release publishes under `next`.
   4. Merge the pull request, which publishes the release under `next`. Release 8.0 stays `8.0.1` whatever happens next.
   5. On the merged commit, after `pnpm build`, run `node test/integration/scripts/save-stored-samples.ts --compare published`. It writes the samples of step 4 with the published packages and lists every file that differs, apart from times. If one does, the committed samples are not what users have: replace the release's folder with what the published packages wrote, in `wip/published-stored-samples/samples`.
   6. Once Composer and the `prisma` CLI that go with it are released, promote it to `latest`, as [Promoting a release to `latest`](#promoting-a-release-to-latest) describes. Until then, a bare install still gets the last release candidate.

   If the publish fails part-way, run it again as [Publishing again](#publishing-again-or-under-beta) describes, before anything else merges to `main`: a package that is already on npm at its version is left alone. If it stops before publishing because the committed versions are stale, follow the second paragraph of that section instead.

**After the promotion to `latest`**

8. **Once release 8.0 is promoted to `latest`, mark the old release candidates as deprecated,** so that a user who is still on one is sent to the release notes. Do it only after that promotion: before it, a plain install still gets an `8.0.0-rc.N` and would print a message saying 8.0 is out. Nothing depends on this step: `8.0.1` and `8.0.1-ea.0` already sort above every `8.0.0-rc.N`. The publish workflow does not do it. Someone with rights on the `@prisma` packages on npm runs this once for each package in the table of step 1, with the same message every time:

   ```bash
   npm deprecate "@prisma/orm-mysql@>=8.0.0-rc.0 <8.0.0" "Prisma 8.0 is released, and this release candidate is no longer maintained. The release notes say what to write in package.json: https://github.com/prisma/orm/releases/tag/v8.0.1"
   ```

   The range matches every `8.0.0-rc.N`, the old-style development builds numbered after a release candidate, such as `8.0.0-rc.25-dev.3`, and no other version. The development builds `8.0.1-dev.N` made before the release stay as they are: they sort below `8.0.1-ea.0`, so no range a user writes for the release accepts them.

9. **In the next pull request, remove this procedure** and "Procedure: cut the next release candidate" from this page, and the "until release 8.0" half of each of this page's other sections. In the same pull request:
   - Remove the expected plan tables in `scripts/fixtures/release-plan/` and the tests in `scripts/release-plan-workspace.test.ts` that compare them. `8.0.1.txt` and `8.1.0.txt` are plans for fixed root versions, and the plan refuses a root version older than the packages' current versions, so `8.0.1.txt` would fail the release pull request for 8.1. `root.txt` is compared only on the release candidates. After release 8.0 the plan for the root version is checked against the committed `package.json` files instead. In [The release plan](#the-release-plan), replace the sentence that says what `scripts/fixtures/release-plan/` holds with one that says this.
   - Remove or rewrite the tests in `scripts/release-plan-workspace.test.ts` that plan or stamp the fixed root version `8.0.1`, for the same reason: the development-build loop, "plans 8.0.1 and 8.1.0 from trees stamped…" and "writes and tags what the printed plans…". Keep `release-plan-packages.test.ts`: it plans from fixed current versions, so it does not break.
   - Remove the two sentences about release 8.0 from steps 1 and 3 of the `publish-npm-version` skill, because one of them links to this procedure.

## Publishing again, or under `beta`

If a publish fails for a temporary reason, such as a registry error, run the `Publish to npm` workflow by hand from `main` with `dist-tag=next` and `dry-run=false`. A `next` run is a release run: it publishes the root version at the current commit again under `next`, with the same checks, GitHub Release, prisma-cli notification and development build as the release push. It never moves `latest`, and a run with `dist-tag=latest` is refused. Run it before anything else merges to `main`. The run uses the newest commit of `main`, and a package that is already on npm is left alone, so after a later merge the packages that were still missing would be published from different code than the rest.

If the publish stopped because the committed versions differ from the ones `set-version.ts` plans, for example because a change to `levels.ts` merged just before the release, publishing again does not help. On a new branch, run `node scripts/set-version.ts <version>` and then `pnpm install --lockfile-only`, because the versions are also written into `pnpm-lock.yaml`, and open a pull request with the result. Once it merges, run the workflow by hand from `main` with `dist-tag=next` and `dry-run=false`.

The same manual run with `dist-tag=beta` publishes a build under `beta`, with no development build. It publishes each package at the version the release plan gives it, so it does nothing for a package whose version is already on npm. While a raised level waits for its release, it would publish that package early; see [Changing a package's level](#changing-a-packages-level). Never run it while a release has no tag yet, for example after the check of committed versions stopped it: it would publish the release's versions under `beta`, and create the release's tag `v<version>` at that commit, which the `API compatibility` job then reads as the release.

## Procedure: check a change to the release tooling

After changing `publish.yml`, `set-version.ts`, `determine-version.ts` (which works out the version and tag to publish), the publish script ([`scripts/publish-packages.mjs`](../../scripts/publish-packages.mjs)), the release plan or a build script, run the `Publish to npm` workflow by hand on your branch with `dry-run` left on, which is the default. It runs `pnpm publish --dry-run` for every package. It publishes nothing, and creates no tag and no GitHub Release. Which checks run depends on `dist-tag`:

| `dist-tag` | Checks |
| --- | --- |
| `next`, the default | every check a release runs, except the release-notes check, which only a real release needs, because only it creates a GitHub Release. The upgrade-instructions check then fails if any upgrade fragment is pending, as it does for a release. |
| `beta` | the same, except that the check of committed versions is skipped and pending upgrade fragments are allowed, as for a development build. Every package goes under the `beta` tag, so the run does not show the npm tag each package would get. |

Use `next` when no upgrade fragment is pending, which is when `upgrade-instructions/pending/` is empty, and `beta` otherwise. The check of committed versions that `beta` skips compares each published package's committed version with what the release plan gives. CI makes that comparison on every pull request, and compares the ranges too.

The run succeeds when every step passes. In its log, the step that sets the versions lists every package with the version it would publish. A dry run computes no development build, so a change to how `determine-version.ts` numbers development builds is checked by its unit tests, `scripts/determine-version-utils.test.ts`, and not by this run.

After changing the promotion jobs of `publish.yml` or `scripts/promote-release.ts`, run the `Publish to npm` workflow by hand on your branch with `promote-version` set to the newest release's version and `dry-run` left on. Its check job runs your branch's script against that release's tag and changes nothing. The job that moves the tags runs only from `main`, so its steps are covered by `scripts/promote-workflow.test.mjs`.
