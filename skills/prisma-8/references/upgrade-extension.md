# Upgrade Prisma 8 (extension)

This reference upgrades a project that **is** a Prisma 8 extension — a package that consumes the framework SPI (`@prisma/orm-framework`, `@prisma/orm-family-sql` or `@prisma/orm-family-mongo`, `@prisma/orm-toolchain`, `@prisma/orm-target-*`, each a peer dependency) and exposes contract / middleware / codec / migration surfaces that downstream apps install via `prisma.config.ts`.

If the project you are upgrading is a consumer **app** (it depends on a database package, `@prisma/orm-postgres`, `@prisma/orm-mongo`, `@prisma/orm-sqlite`, `@prisma/orm-mysql` or `@prisma/orm-mariadb`, from its application code), use [`upgrade-app.md`](upgrade-app.md) instead — or both, if the repo contains both a consumer app and an extension package, in which case run the app flow first then this one in the same session.

The per-transition instructions this reference reads live under [`../upgrading/extension/upgrades/`](../upgrading/extension/upgrades/).

## Step 0 — Read the newest release's skill

The skill in the project describes the release installed now. Each release carries the guide of every earlier step, with the corrections made to it since, such as a fixed script, or an instruction to install a later release in place of a step's own `<to>`. An earlier copy lacks the corrections made after it. So read this reference and every step's guide from the skill of the newest published release, even when the user's target is older, and run the guides' scripts from that copy:

1. **Find the newest published release.** Run `pnpm view @prisma/orm-postgres dist-tags.latest dist-tags.next`. The skill ships only in the database packages, such as `@prisma/orm-postgres`, and each carries the same skill, so take it from `@prisma/orm-postgres` whatever database the extension serves. Take the greater of the two versions: `8.0.0-rc.27` is greater than `8.0.0-rc.25`, so compare the numbers after `rc.`, not the text, and `8.0.1` is greater than every `8.0.0-rc.N`.
2. **Download its skill.** Unpack that release's package in a new, empty folder outside the project and outside every agent skills folder (`.agents/skills/`, `.claude/skills/`, `.cursor/skills/`, `.windsurf/skills/`), which `prisma skills sync` writes:

   ```sh
   dir="$(mktemp -d)"
   curl -fsSL "$(pnpm view @prisma/orm-postgres@<newest> dist.tarball)" | tar -xz -C "$dir"
   echo "$dir/package/skills/prisma-8"
   ```

   The folder it prints is the skill's folder, which this reference and the guides call `<skill>`. If the download fails, stop and tell the user: the upgrade's installs need the same registry.
3. **Read from that copy.** Read this reference again from `<skill>/references/upgrade-extension.md`, unless that is the copy you are reading, and follow it from here. Read each step's guide from `<skill>/upgrading/extension/upgrades/<from>-to-<to>/instructions.md`. Where a guide runs a script from the project's skill copy, such as `node .agents/skills/prisma-8/upgrading/...`, run the same path under `<skill>`, still from the project root: `node <skill>/upgrading/...`.
4. **Do not sync the skill until the chain is done.** During the upgrade, do not run `prisma skills sync`, and ignore the line a `prisma` command prints when the project's skill copy differs from the installed packages: a sync would bring back the installed release's copy. Sync once, when the chain is done.

## Role detection

This flow applies when the project **is** a Prisma 8 extension, a library integration such as `@prisma/orm-better-auth`, or a database package built outside this repository ([`build-a-target-package.md`](build-a-target-package.md)). It is one when either holds:

- `package.json` declares `@prisma/orm-framework` or another `@prisma/orm-*` platform package under `peerDependencies`, whatever else it declares (`@prisma/orm-extension-supabase` also names `@prisma/orm-postgres` as a peer, and is an extension); or
- it declares a platform package under `dependencies` with no database package (`@prisma/orm-postgres`, `@prisma/orm-mongo`, …) beside it, as an extension written for an earlier release does, and its `name` matches `^@.*/extension-` (the convention used by `@prisma/orm-extension-pgvector`, etc.), its `keywords` include `prisma-orm-extension`, or a sibling app's `prisma.config.ts` in the same monorepo lists it as an `extensions` entry.

An application never names a platform package as a peer, so a package that does is never an application.

If the repository also holds an application, in a `package.json` of its own, run [`upgrade-app.md`](upgrade-app.md) for it first, then this flow for the extension, in the same session.

If detection is ambiguous, ask the user which role to operate under.

## Version detection

- **From-version.** Read the installed Prisma 8 version from `pnpm-lock.yaml` (or `package-lock.json` / `yarn.lock`): take the resolved version of any `@prisma/orm-*` platform package (`@prisma/orm-framework`, `@prisma/orm-family-*`, `@prisma/orm-target-*`, `@prisma/orm-toolchain`). Do not read it from an extension published by someone else, which has its own version.
  - **On the `8.0.0` release candidates,** compare the full version strings, including the part after the hyphen. `8.0.0-rc.10` and `8.0.0-rc.11` are different versions, and different steps in the chain below.
  - **From release 8.0,** a step is named by the release, which is the major and minor: `8.0-to-8.1`. So the from-version is the release that a package's version belongs to. `8.0.1-ea.0`, `8.0.1` and `8.0.2` all belong to release `8.0`. (A platform package below GA has a level suffix, such as `8.0.1-ea.0` for `@prisma/orm-family-mongo`.)
  - **What counts as a version of a release.** Release 8.0 starts at `8.0.1` for a GA package and `8.0.1-ea.0` (or `-preview.0`, `-rc.0`) for one below GA. A version `8.0.0-rc.N` is a release candidate, which is a step of its own, not a version of release 8.0, although its major and minor are `8.0`. A version with `-dev.` in it is a development build and is not a version of any release. Wherever this reference says "a version in the `<to>` release" or "the first version in the `<to>` release", it means this.
  - If the lockfile shows the platform packages on different releases, the lowest is the from-version.
- **To-version.** Either the version the user specified, or whatever `npm view @prisma/orm-framework dist-tags.latest` reports. From release 8.0, the target is the release that version belongs to: `8.0.1` is release 8.0. `latest` is moved to a release some hours after it is published under `next`. If the user asks for a release that is only under `next`, such as release 8.0 while `latest` still reports an `8.0.0-rc.N`, take that release as the target.

Report both back to the user before continuing.

## Transition chain

If the from-to delta spans more than one release (e.g. `0.6 → 0.8`), build the chain of steps between them:

```text
0.6 → 0.7 → 0.8
```

The [`../upgrading/extension/upgrades/`](../upgrading/extension/upgrades/) directories name the steps — read the chain off the directory names rather than deriving it arithmetically. Each directory is `<from>-to-<to>`. A step normally spans one stable minor (`0.7-to-0.8`) or one release candidate (`8.0.0-rc.1-to-8.0.0-rc.2`). When intermediate versions were not published, a guide may span a larger hop; follow the available directory chain rather than inventing missing steps. Moving onto the release candidates from the last stable minor is a single step of its own (`0.17-to-8.0.0-rc.1`), and so is moving from the last release candidate to release 8.0 (`8.0.0-rc.30-to-8.0`).

A step's `<to>` need not be `latest` on npm, now or ever: `8.0.0-rc.30` may never have been. Install each step by the versions the bump step writes, and find its `prisma` in the list of published versions, not through a tag.

Apply each step in order, fully: bump, install, run instructions, check pins, validate, commit — before moving to the next. The one exception is a step that a package with versions of its own, or `prisma`, has no release for; the bump step says when to take steps together. A step's own guide can also tell you to take it together with a later step; do so, as [Steps taken together](upgrade-app.md#steps-taken-together) describes for an application and the bump step below describes for this flow. Before the one bump of steps taken together, read every grouped step's guide and do the steps each one's order section puts before the upgrade or before the install, in the chain's order, with the release installed now; if one of them needs a release in between installed, stop and tell the user. Halt the chain on the first failed step.

**Publish once, after the last step.** When a guide says to publish the extension, or to write its release notes, do it for the version built on the last step's release. The notes then cover every step.

## Per-step flow

This flow assumes you are an **external extension author**: your extension lives in its own repository and gets `@prisma/orm-*` from npm. Extensions inside the Prisma ORM repository do not run this skill. Their versions and ranges are written by `pnpm bump-version` and `scripts/set-version.ts`, from the repository's release plan.

For each `(from, to)` step in the chain:

Before the bump, read the step's guide, `<skill>/upgrading/extension/upgrades/<from>-to-<to>/instructions.md`. If its section that orders the steps, such as `Order of the steps`, has steps to do before you upgrade or before the install, do them first, with the release the project is on now. Then start at 1.

1. **Bump `@prisma/orm-*` deps.** What to write depends on the release:
   - **On the `8.0.0` release candidates,** rewrite every `@prisma/orm-*` entry in the extension's `package.json` to the exact `<to>` version, such as `"8.0.0-rc.11"`, except a package with versions of its own (below): no caret, no tilde, no range, and no `workspace:` specifier. The exact-pin rule below says why. All entries move to the same version. That includes another extension [released with the ORM](upgrade-app.md#pre-flight--extension-compatibility), such as `@prisma/orm-extension-pgvector`: each of those lists the others at that release's version.
   - **From release 8.0,** the two sections of `package.json` differ.
     - Under `peerDependencies`, write the ranges that [the last section](#from-release-80-number-your-package-and-declare-ranges) gives, except for a package with versions of its own (below). They say which releases your package accepts, and a caret there need not change at every step.
     - Under `devDependencies`, write each package's first version in the `<to>` release, again except for a package with versions of its own, so that your build and tests run against `<to>`: `8.2.0` for a GA package at the step to release 8.2, whatever the peer range says. Put a tilde in front of every one, such as `~8.2.0` or `~8.2.0-ea.0`. A tilde stays within `<to>` and still takes its fixes. A caret would let the install take a later release, whose instructions have not been applied, and would let a GA package move ahead of a package below GA that the tests use.

   Where each entry goes is the same on every release:
   - A package that the extension's shipped code imports belongs under `peerDependencies`, and again under `devDependencies`.
   - A package that only the extension's tests use, such as a database package the tests run against, belongs under `devDependencies` alone.
   - Move any entry that is still under `dependencies` or `optionalDependencies`. An extension written for an earlier release had the framework, the family and the toolchain as ordinary dependencies.

   **A package with versions of its own.** A Prisma package is released with the ORM at this step only when it has a version in the `<to>` release, as [Version detection](#version-detection) defines it, whose `repository.url` names `prisma/orm` itself, as [the application pre-flight](upgrade-app.md#pre-flight--extension-compatibility) describes. Any other package your extension uses has versions of its own, even when its name starts with `@prisma/orm-`: an extension published by someone else, a package Prisma publishes from another repository, or one that moved out of the ORM repository. If you cannot tell which kind a package is, treat it as one with versions of its own; the search below finds the right version for either kind. Do not write `<to>`, or a version derived from it, for such a package: that version may never be published. Find the newest release of it whose every entry accepts this step's versions, reading its entries on `@prisma/orm-*` packages and on the other packages with versions of their own as step 3 of the application pre-flight does. If it has none, but has one for a later step of the chain, take the steps up to that later step together, as [Steps taken together](upgrade-app.md#steps-taken-together) describes for an application. In this flow that means: do step 1, the bump, once, to the later step's versions; step 2, the install, once; step 3, the pin check, once, after the install; then steps 4 and 5, reading and applying the upgrade instructions, for every step from the first of them to the later one, in order; then step 6, validation, and step 7, the commit, once. If no later step has one either, halt before this step's install and tell the user which package has no release for which Prisma version. Write the release you found:
   - on the `8.0.0` release candidates, as its exact version, under `devDependencies`, and also under `peerDependencies` when the extension's shipped code imports it, as above;
   - from release 8.0, under `devDependencies`, with a tilde on that release's version, such as `~8.0.1-ea.0`, or as the exact version when the tilde would also accept a later release of it that does not accept this step, because the install takes the newest release a range accepts; under `peerDependencies`, when the shipped code imports it, the range [the last section](#from-release-80-number-your-package-and-declare-ranges) gives for that package's level, taken from that release's version and not from `<to>`, such as `^8.0.1` for a GA version `8.0.1` or `~8.0.1-ea.0` for a version below GA.

   **The `prisma` command-line tool.** If the extension lists `prisma` under `devDependencies`, to run `prisma` commands such as `prisma contract emit` in its build or tests, choose its version as [Choosing the `prisma` version](upgrade-app.md#choosing-the-prisma-version) describes: on the `8.0.0` release candidates its toolchain must be exactly `<to>`, and so must its framework where it lists one; from release 8.0 they must be in the `<to>` release, which no `8.0.0-rc.N` version is. This matters more for an extension than for an application: the files your build ships and the commands your tests run come from the toolchain that `prisma` brings, not from the one your extension lists.

   If no `prisma` version fits a step that is not the last of the chain, take that step, and every step after it that no `prisma` version fits either, together with the next step that a `prisma` version fits, as for a package with versions of its own above: a `prisma` command must run on the toolchain of the packages installed at that time. If no `prisma` version fits any of the remaining steps, take the run together with the last step of the chain, which then uses the overrides below. If none fits the last step, which is normal on the day of a release, because `prisma` is published after the ORM, move `prisma` to its `latest` version and make it use this step's versions with pnpm overrides. Use `<to>` on the release candidates, and from release 8.0 the versions your `devDependencies` resolve to:

   ```json
   "pnpm": {
     "overrides": {
       "prisma>@prisma/orm-toolchain": "<version this step installs>",
       "prisma>@prisma/orm-framework": "<version this step installs>"
     }
   }
   ```

   The toolchain names one exact `@prisma/cli-engine` as a peer dependency. Under the overrides it runs on the engine that `prisma` brings, and the install may print a peer dependency warning for it when the two versions differ. Leave the engine alone: `prisma` itself runs on that engine, and ADR 329 says the toolchain still reads a config made by an engine of another version.

   The overrides can also go under the `overrides` key of `pnpm-workspace.yaml`, or in your package manager's equivalent. They run `prisma` with a toolchain it was not released with, so they are a stopgap. Do not publish a release of your extension built while they are in place. Once a `prisma` version that fits is published, move `prisma` to it, remove the overrides, and run the install and validation again.

   The skill itself ships inside the Prisma packages, so bumping them is what updates it. There is no separate skill package to bump.

2. **Install.** Run `pnpm install` (or the project's lockfile-managing command). The extension's source is now broken against the new SPI — the upgrade instructions for `<from> → <to>` exist to fix it.

3. **Check pins.** This check is for the `8.0.0` release candidates. From release 8.0 it does not apply, because the entries are ranges, described in [the last section](#from-release-80-number-your-package-and-declare-ranges). On the release candidates:
   - every `@prisma/orm-*` entry under `peerDependencies` or `devDependencies` must be the single exact string `<to>`;
   - every such peer dependency must also be under `devDependencies`;
   - none may be under `dependencies` or `optionalDependencies`.

   A development dependency with no peer entry is one that only the tests use, and passes. A package with versions of its own keeps the version the bump step chose; name each one after `<to>` so the check does not compare its version with `<to>`. It still checks where the package is listed, that its version is exact, and that its peer and development entries are the same version, also for a named package whose name does not start with `@prisma/orm-`. This prints any entry that breaks the rule, and exits 1:

   ```bash
   node -e 'const p=require("./package.json");const [to,...own]=process.argv.slice(1);const ours=(n)=>n.startsWith("@prisma/orm-");const bad=[];for(const f of ["dependencies","optionalDependencies"])for(const n of Object.keys(p[f]??{}))if(ours(n)||own.includes(n))bad.push(f+": "+n+" belongs in peerDependencies, or in devDependencies alone if only tests use it");for(const f of ["peerDependencies","devDependencies"])for(const [n,v] of Object.entries(p[f]??{}))if((ours(n)||own.includes(n))&&(own.includes(n)?!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(v)||(f==="peerDependencies"&&n in (p.devDependencies??{})&&p.devDependencies[n]!==v):v!==to))bad.push(f+": "+n+"@"+v);for(const n of Object.keys(p.peerDependencies??{}))if((ours(n)||own.includes(n))&&!(n in (p.devDependencies??{})))bad.push("devDependencies: "+n+" is missing");if(bad.length){console.error(bad.join("\n"));process.exit(1)}' <to> [<package with versions of its own> ...]
   ```

   If it fails, the bump step did not rewrite every entry. Fix the entries it printed and run it again before going on.

4. **Read the upgrade instructions.** Load `<skill>/upgrading/extension/upgrades/<from>-to-<to>/instructions.md`, from the newest release's skill ([Step 0](#step-0--read-the-newest-releases-skill)). Parse the YAML frontmatter and pay particular attention to its `changes[]` array.

5. **Apply each change.** When the guide's body has a section that orders the steps, such as `Order of the steps`, apply the changes in that order: it says which script runs before which, and when to sign the databases and when to plan and apply a migration. Where an entry's prose says to sign or migrate, do it at the step that section names. Otherwise take the entries in the order of `changes[]`. For each entry in `changes[]`:
   - If the entry has a `detection` block (a glob + content predicate), run it. If no files match, skip this change. Run the glob over the project's own files: skip `node_modules`, and build output such as `dist`, `build`, `.next` or `out` (whatever directories the project's build writes). A match there is generated code, which the next build rewrites; editing it changes nothing. Migration snapshots under `migrations/snapshots/` are committed files, not build output, so keep them.
   - How a `detection` block runs: `glob` selects files relative to the project root. Each `matches` entry, once read from the YAML, is a JavaScript regular expression, built as `new RegExp(pattern)` with no flags and tested against the whole content of one file at a time; some older guides call these entries `regex`, which means the same. Each `contains` entry is a plain substring. A file is a hit when any entry matches it, or, when the block sets `anyMatch: false`, only when every entry matches it; `anyMatch: true` changes nothing. Patterns may span lines, and some look at the whole file (for example, to skip a file that declares something elsewhere in it), so a line-by-line search such as `grep` or `rg` without `-U` is not the same test and can report files the pattern excludes. Do not use `rg --pcre2` either: some patterns have a lookbehind of unbounded length, such as `(?<!\b(?:import|export)\s+(?:type\s+)?\{[^}]*)`, which PCRE2 refuses with "length of lookbehind assertion is not limited". From a shell, run the detection with the skill's script, with any Node.js version Prisma 8 supports, from the project root. For example, for the `boolean-codec-type-takes-codec-types` change of the `8.0.0-rc.26` to `8.0.0-rc.27` guide:

     ```sh
     node <skill>/references/scripts/find-detection-hits.ts '**/*.{ts,tsx,mts,cts}' '(?<!\b(?:import|export)\s+(?:type\s+)?\{[^}]*)\bBooleanCodecType\b(?!\s*<)'
     ```

     After the script's path, give `--all` if the block sets `anyMatch: false`, then the change's `glob`, then each of its `matches` or `regex` entries; if it has `contains` entries, add `--contains` and then each of them. Pass each entry as it reads once decoded from the YAML: in a single-quoted YAML entry, `''` stands for one `'`; in a double-quoted one, `\\` stands for one `\` and `\"` for one `"`, so `"(['\"])x\\1"` decodes to `(['"])x\1`. Put each argument in single quotes, so that the shell does not expand the glob or change the pattern, and write each `'` inside one as `'\''`. So the YAML entry `'[''"]'` becomes the argument `'['\''"]'`. The script prints each file that is a hit, relative to the project root. It skips `node_modules` and `.git`, and does not follow symbolic links; a `**` does not enter a folder whose name starts with a dot, but a glob that names one, such as `.github/workflows/*.yml`, does. Leave out the hits in build output yourself.
   - If the entry has no `detection`, apply unconditionally.
   - If the entry names a `script:` (a relative path next to `instructions.md`), invoke it from the project root:
     - `*.ts` → the command the guide's prose gives, such as `node <script>` (every Node.js version Prisma 8 supports runs TypeScript directly); with no command in the prose, `pnpm exec tsx <skill>/upgrading/extension/upgrades/<from>-to-<to>/<script>`
     - `*.sh` → `bash <skill>/upgrading/extension/upgrades/<from>-to-<to>/<script>`
     - codemods → invoke per the script's own `instructions.md` prose.
   - If the entry has no `script`, follow the prose body in `instructions.md` directly.

   If `changes[]` is empty (the placeholder shape for transitions with no extension-side breaking changes), this sub-step is a no-op — proceed to validation.

6. **Validate.** Run `pnpm build && pnpm test` (or the project's equivalent — the `scripts` field of the extension's `package.json` is the discovery surface). If anything is red, halt the chain. Do **not** auto-roll-back; surface the failure to the user with the failing change's `id` (from the frontmatter), the file paths the change operated on, and the inferred remediation.

7. **Commit.** Create one commit containing this step's changes: the `package.json` bump, the lockfile churn from `pnpm install`, and any source-file rewrites from the applied changes. Use the message:

   ```text
   chore: upgrade @prisma/orm-* to <to-version>
   ```

   (Or the extension's own commit-message convention, if it has one.) One commit per step — never squash steps, except that [steps taken together](upgrade-app.md#steps-taken-together) are one commit, which names each of them.

Move on to the next step. Repeat.

## Exact-pin rule

This rule is for the steps between the `8.0.0` release candidates. From release 8.0, ranges replace it; see [the last section](#from-release-80-number-your-package-and-declare-ranges).

A Prisma 8 extension names every `@prisma/orm-*` package its shipped code uses, another extension published from the Prisma repository included, as a **peer dependency** at a single **exact** version (no `^`, no `~`, no range, no wildcard, no `workspace:` specifier in the published `package.json`), and lists the same packages under `devDependencies` at that version, so its own build and tests install them. A package of ours that only its tests use is a development dependency alone, at that version. None of them is an ordinary dependency. All of those entries share the same version. A package with versions of its own is the exception: it goes in the same places, a development dependency always and a peer dependency when the shipped code imports it, but at its own version, which the bump step says how to choose. The pin advances after each successful upgrade step, release-candidate steps included.

The version is the one the application's database package (`@prisma/orm-postgres`, `@prisma/orm-mongo`, …) uses.

An application must have one copy of each Prisma package, and peer dependencies are what make the package manager check that. A version that does not match is reported at install: npm refuses, and pnpm, Yarn and Bun install and print a peer dependency warning, so read the warnings. With an ordinary dependency, a version that does not fit would quietly become a second copy, which fails at run time.

To list every copy and the package that brought it, run `npm ls @prisma/orm-framework`, `pnpm why @prisma/orm-framework` or `bun why @prisma/orm-framework`. [ADR 329](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md) explains the reasons, and the one case peer dependencies do not cover, a monorepo with applications on different Prisma releases.

The one-line check in step 3 of the per-step flow enforces the rule. If the extension's CI runs that check, change the version it passes at each release-candidate step, and remove the check at the step to release 8.0, where it would fail on the ranges.

## From release 8.0: number your package and declare ranges

From release 8.0, Prisma's packages share a release number, which is the major and minor of the version. Each package then has its own patch number, or a level suffix such as `-preview.0` while it is below Generally Available (GA). [Versions and support](https://github.com/prisma/orm/blob/main/docs/oss/versioning.md#version-numbers) explains the scheme. For a package maintained outside the Prisma repository we recommend the same convention ([ADR 330](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md#packages-maintained-outside-this-repository)).

**Your package's version.** Take the major and minor of the first Prisma release your package works with. The patch number is your own. A package built on release `8.1` is `8.1.0`, then `8.1.1` and `8.1.2` for your own changes. The number means "needs at least this release". It does not have to equal the application's release.

**The ranges you list on Prisma's packages,** as peer dependencies:

| Situation | Range | Example |
| --- | --- | --- |
| A GA package, and you use only its GA functions | A caret on the first release your package works with | `^8.1.0` |
| A GA package, and you use a function below GA, such as `preview_search` | A tilde: that function may change in the next release | `~8.1.0` |
| A package below GA, released with the ORM | A tilde on its first version in that release | `~8.1.0-preview.0` |
| A package with versions of its own | The range for its level, on the newest release of it that accepts the step, found as the bump step says | `^1.4.0` |

With a caret, your package keeps working when an application moves to a later release: a package at `8.1.2` that lists `^8.1.0` works in an application on `8.4`. An application on a release below `8.1` gets a mismatch reported at install. With a tilde, you publish a new version of your package for each Prisma release.

**At release 8.0, write `^8.0.1` and `~8.0.1-ea.0`** (or `-preview.0`, `-rc.0`). Every Prisma package starts release 8.0 at patch 1. Never write `8.0.0` in a range on Prisma's packages: `~8.0.0-ea.0` accepts the old `8.0.0-rc.N` release candidates, because `rc` sorts after `ea`, and some package managers then install one.

The convention has two costs. A feature of yours that needs no newer Prisma release ships as a patch. And once your package is GA, you cannot make a breaking change of your own until Prisma's next major version.

## When the chain is done

Run `prisma skills sync`, so the project's copy of the skill matches the release now installed, and commit it if the project tracks it. Report back to the user: the number of steps applied, the SHAs of the commits you made, and any open follow-ups. If the overrides for `prisma` are in place, say so: do not publish a release built with them. Once a `prisma` version that fits is published, move `prisma` to it, remove the overrides, and install and validate again.

## Failure surfaces

When a step fails:

- Surface a structured error with code `PN-UPGRADE-NNNN`, the failing change's `id`, the file paths the change touched (or the lockfile, or the pin check, or the validation command), and the inferred remediation.
- Do not retry automatically.
- Do not auto-roll-back the commit. The user can revert if they want a clean slate.
