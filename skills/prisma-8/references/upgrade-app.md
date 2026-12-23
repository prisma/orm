# Upgrade Prisma 8 (user app)

This reference upgrades a project that **consumes** Prisma 8 via the public package API (a database package, `@prisma/orm-postgres`, `@prisma/orm-mongo`, `@prisma/orm-sqlite`, `@prisma/orm-mysql` or `@prisma/orm-mariadb`, the contract files in `prisma/`, etc.). Package names below are the published `@prisma/orm-*` names, which is what `package.json`, the lockfile, and the registry use. The other references in this skill use the same names. If the project is itself a Prisma 8 *extension*, use [`upgrade-extension.md`](upgrade-extension.md) instead — or both, if the repo contains both an app and an extension package.

The per-transition instructions this reference reads live under [`../upgrading/app/upgrades/`](../upgrading/app/upgrades/).

## Step 0 — Read the newest release's skill

The skill in the project describes the release installed now. Each release carries the guide of every earlier step, with the corrections made to it since, such as a fixed script, or an instruction to install a later release in place of a step's own `<to>`. An earlier copy lacks the corrections made after it. So read this reference and every step's guide from the skill of the newest published release, even when the user's target is older, and run the guides' scripts from that copy:

1. **Find the newest published release.** Run `pnpm view <database package> dist-tags.latest dist-tags.next`, with the project's database package, such as `@prisma/orm-postgres`. Take the greater of the two versions: `8.0.0-rc.27` is greater than `8.0.0-rc.25`, so compare the numbers after `rc.`, not the text, and `8.0.1` is greater than every `8.0.0-rc.N`.
2. **Download its skill.** Unpack that release's package in a new, empty folder outside the project and outside every agent skills folder (`.agents/skills/`, `.claude/skills/`, `.cursor/skills/`, `.windsurf/skills/`), which `prisma skills sync` writes:

   ```sh
   dir="$(mktemp -d)"
   curl -fsSL "$(pnpm view <database package>@<newest> dist.tarball)" | tar -xz -C "$dir"
   echo "$dir/package/skills/prisma-8"
   ```

   The folder it prints is the skill's folder, which this reference and the guides call `<skill>`. If the download fails, stop and tell the user: the upgrade's installs need the same registry.
3. **Read from that copy.** Read this reference again from `<skill>/references/upgrade-app.md`, unless that is the copy you are reading, and follow it from here. Read each step's guide from `<skill>/upgrading/app/upgrades/<from>-to-<to>/instructions.md`. Where a guide runs a script from the project's skill copy, such as `node .agents/skills/prisma-8/upgrading/...`, run the same path under `<skill>`, still from the project root: `node <skill>/upgrading/...`.
4. **Do not sync the skill until the chain is done.** During the upgrade, do not run `prisma skills sync`, and ignore the line a `prisma` command prints when the project's skill copy differs from the installed packages: a sync would bring back the installed release's copy. Sync once, when the chain is done.

## Pre-flight — extension compatibility

Before changing any code, work out how far the chain can go. The application can take a step only when every extension published by someone else has a release that accepts the Prisma versions of that step.

- **On the `8.0.0` release candidates,** an extension lists every `@prisma/orm-*` package it uses as a peer dependency at one exact version, with no caret and no range. That version is the one release the extension was validated against. An application on any other release makes the extension's peer dependencies disagree with the application's own lines, until the extension publishes a release for it.
- **From release 8.0,** an extension normally lists a caret on the first release it works with, such as `^8.1.0`, which accepts every later release in the major. Such an extension does not limit how far the application can go. It limits it only when it lists a range within one minor, such as `~8.1.0`, or an exact version.

When the lines disagree, npm refuses the install if the packages that disagree are ones the application lists itself. pnpm, Yarn and Bun install anyway and print a peer dependency warning, so a successful install does not prove that the versions match.

**Which packages are released with the ORM.** Some Prisma packages are published from the Prisma ORM repository, `prisma/orm`, at every release, such as `@prisma/orm-extension-pgvector`, `@prisma/orm-postgres-contrib` and `@prisma/orm-better-auth`. Each lists the other Prisma packages at that release, so it moves to `<to>` together with the database package in the bump step below, and does not limit how far the application can go. Other packages have versions of their own and are published when their maintainer chooses, even when their name starts with `@prisma/orm-`: Prisma publishes some from other repositories, and a package released with the ORM can move to a repository of its own.

Each published version says where it came from, in the `repository.url` of its `package.json`. Decide at each step of the chain: a package is released with the ORM at that step when it has a version in that step's release (`<to>` itself on the `8.0.0` release candidates; from release 8.0, a version in the `<to>` release, as [Version detection](#version-detection) defines it, such as `8.0.1` or `8.0.1-ea.0` and never `8.0.0-rc.25`), and that version's `repository.url` names the repository `prisma/orm` itself, such as `https://github.com/prisma/orm.git`. A repository whose name only starts the same way, such as `prisma/orm-extension-<name>`, is another repository. `pnpm view <name> versions --json` lists the versions, and `pnpm view <name>@<version> repository.url` reads the field; for the installed version, read `node_modules/<name>/package.json`. Any other package has versions of its own at that step: treat it as an extension published by someone else, which this pre-flight covers. Never derive its version from `<to>`, which can name a version that was never published.

If you cannot tell which kind a package is, treat it as one with versions of its own. That is safe: the pre-flight takes the newest release that accepts the step, and for a package released with the ORM that is its version in `<to>`.

Steps:

1. **Read `prisma.config.ts`** (or its TS-discoverable equivalent at the project root) and enumerate the list of extension packages it imports. Each `extensions: [...]` entry corresponds to an installed npm package. Add any other package in the project's `package.json` that names an `@prisma/orm-*` package as a peer dependency, such as a library integration. Leave out a package that is released with the ORM at every step of the chain, as described above.
2. **For each extension**, read its installed `package.json` from `node_modules/<extension-package-name>/package.json` and find every `@prisma/orm-*` entry under `dependencies`, `peerDependencies`, or `optionalDependencies` (`@prisma/orm-framework`, `@prisma/orm-family-sql` or `@prisma/orm-family-mongo`, `@prisma/orm-toolchain`, and a `@prisma/orm-target-*` package), and every entry there on another package that step 1 listed, which has versions of its own whatever its name. On the release candidates, by construction those entries are exact-version pins (e.g. `"8.0.0-rc.11"`), set when the extension author last ran their own upgrade.
3. **Find each extension's releases.** List its published versions with `pnpm view <extension> versions --json`. For each version, read the entries step 2 names, under `dependencies`, `peerDependencies` and `optionalDependencies`: `pnpm view <extension>@<version> dependencies peerDependencies optionalDependencies --json`. Then, for each step in the chain below, work out the version each of those packages has at that step, as the bump step of the per-step flow defines it:
   - on the `8.0.0` release candidates, it is `<to>` itself;
   - from release 8.0, it is the version the install will take for the entry the bump step writes: the newest published version that entry accepts. The bump step writes the package's first version in the `<to>` release, as [Version detection](#version-detection) defines it, such as `8.0.1` for a GA package and `8.0.1-ea.0` for one below GA, with a caret or a tilde, so once `8.0.2` is published the install takes `8.0.2`, and an extension that names exactly `8.0.1` does not accept it;
   - for a package with versions of its own, such as another extension, it is the release this pre-flight notes for that package at that step.

   Note, for each step, the newest release of each extension whose every entry accepts its package's version at that step. Several releases can accept the same step; take the newest.
4. **Find the last step every extension allows.** Walk the chain from the first step. A step for which some extension has no release, while a later step of the chain has one for it, does not stop the chain: the steps up to that later step are taken together, as [Steps taken together](#steps-taken-together) describes. The chain can go as far as the last step for which every extension has a release. If that is short of the user's target, tell the user before installing anything: which extension has no release for which Prisma version, how far the upgrade can go, and their options:
   - (a) Wait for, or ask for, a release of the extension for that version, then re-run.
   - (b) Upgrade only as far as the last step every extension allows.
   - (c) Remove the extension, and upgrade without it.

   If an extension does have a release for the step, but that release pins another package with versions of its own exactly, at a version other than the one this pre-flight noted for that package, say that instead of reporting a missing release: name the extension's release, its pin, and the version noted for the other package.

5. **Check the `prisma` command-line tool.** The project needs its own `prisma`: a `prisma` installed globally has its own copy of the ORM packages, and from `prisma` 8.0.0-rc.37 it refuses ORM commands in a project that has the ORM packages. If the project does not list `prisma`, the bump step adds it as a development dependency. Either way, find for each step the `prisma` version that fits it, as [Choosing the `prisma` version](#choosing-the-prisma-version) describes, and choose it by the release it carries. A step no `prisma` version fits, while a later step of the chain has one, is taken together with that later step. The chain goes no further than the last step a `prisma` version fits. If that is short of the user's target, tell the user before installing anything, as in step 4: which step has no `prisma` version, and how far the upgrade can go. When the step is to the newest release, a `prisma` version that carries it is normally published within a few days of the ORM, so the user can wait and re-run. For an older step none will come, so the user can only upgrade that far. Do this before steps 2 to 4 compare extensions with a step: the step resolves `@prisma/orm-toolchain` and `@prisma/orm-framework` to the versions its `prisma` depends on, so those are the versions each extension must accept.

Do not skip a step's upgrade instructions, do not install an extension at a release that names another Prisma version, and do not install past the last step every extension and `prisma` allow.

If step 1 finds no extension, skip steps 2 to 4. Step 5 always runs.

## Role detection

This flow applies when the project **consumes** Prisma 8:

- `package.json` declares a database package, `@prisma/orm-postgres`, `@prisma/orm-mongo`, `@prisma/orm-sqlite`, `@prisma/orm-mysql` or `@prisma/orm-mariadb`, under `dependencies` / `devDependencies`, and
- it names no `@prisma/orm-framework` or other platform package under `peerDependencies`: an application lists them under `dependencies` beside its database package. A package that names one as a peer, such as an extension, a library integration or a database package built outside this repository, takes [`upgrade-extension.md`](upgrade-extension.md#role-detection) instead, even when it also lists a database package.

If the repository also holds an extension, in a `package.json` of its own, run **this** flow for the application first and then [`upgrade-extension.md`](upgrade-extension.md) for the extension, in the same session. If detection is ambiguous, ask the user.

## Version detection

- **From-version.** Read the installed Prisma 8 version from `pnpm-lock.yaml` (or `package-lock.json` / `yarn.lock`): take the resolved version of the application's database package, which is `@prisma/orm-postgres`, `@prisma/orm-mongo`, `@prisma/orm-sqlite`, `@prisma/orm-mysql` or `@prisma/orm-mariadb`. Do not read it from an extension published by someone else. Such an extension has its own version, and the pre-flight above deals with it.
  - **On the `8.0.0` release candidates,** compare the full version strings, including the part after the hyphen. `8.0.0-rc.10` and `8.0.0-rc.11` are different versions, and different steps in the chain below.
  - **From release 8.0,** each package has its own patch number or level suffix, and a step is named by the release, which is the major and minor: `8.0-to-8.1`. So the from-version is the release that the database package's version belongs to. `8.0.1-ea.0`, `8.0.1` and `8.0.2` all belong to release `8.0`.
  - **What counts as a version of a release.** Release 8.0 starts at `8.0.1` for a GA package and `8.0.1-ea.0` (or `-preview.0`, `-rc.0`) for one below GA. A version `8.0.0-rc.N` is a release candidate, which is a step of its own, not a version of release 8.0, although its major and minor are `8.0`. A version with `-dev.` in it is a development build and is not a version of any release. Wherever this reference says "a version in the `<to>` release" or "the first version in the `<to>` release", it means this.
  - If the lockfile shows the application's Prisma packages on different releases, which is already a broken state, the **lowest** is the from-version.
- **To-version.** Either the version the user specified, or whatever `npm view @prisma/orm-postgres dist-tags.latest` reports. From release 8.0, the target is the release that version belongs to: `8.0.1` is release 8.0. `latest` is moved to a release some hours after it is published under `next`. If the user asks for a release that is only under `next`, such as release 8.0 while `latest` still reports an `8.0.0-rc.N`, take that release as the target.

Report both back to the user before continuing.

## Transition chain

If the from-to delta spans more than one release (e.g. `0.6 → 0.8`), build the chain of steps between them:

```text
0.6 → 0.7 → 0.8
```

The [`../upgrading/app/upgrades/`](../upgrading/app/upgrades/) directories name the steps — read the chain off the directory names rather than deriving it arithmetically. Each directory is `<from>-to-<to>`. A step normally spans one stable minor (`0.7-to-0.8`) or one release candidate (`8.0.0-rc.1-to-8.0.0-rc.2`). When intermediate versions were not published, a guide may span a larger hop; follow the available directory chain rather than inventing missing steps. Moving onto the release candidates from the last stable minor is a single step of its own (`0.17-to-8.0.0-rc.1`), and so is moving from the last release candidate to release 8.0 (`8.0.0-rc.30-to-8.0`).

A step's `<to>` need not be `latest` on npm, now or ever: `8.0.0-rc.30` may never have been. Install each step by the versions the bump step writes, and find its `prisma` in the list of published versions, not through a tag.

Apply each step in order, fully: bump, install, run instructions, validate, commit — before moving to the next. The one exception is [steps taken together](#steps-taken-together), which the pre-flight, or a step's own guide, decides. Halt the chain on the first failed step; do not skip ahead.

**Deploy once, after the last step.** Each step is a commit, not a deploy. Leave out a guide's deploy steps, such as migrating, updating or signing the databases other than your own development one, until the chain is done; then do them in the chain's order, in one deploy, with the last step's release installed. Before you start, read every guide's order section. The exception is a guide that says to deploy something before you upgrade, or with the release you are on now: do that deploy when the guide says. For example, the guide to `8.0.0-rc.30` has every database deployed at `8.0.0-rc.29` first.

The chain order does not depend on which extensions are installed; the pre-flight works out how far it can go and which steps are taken together, and a step's own guide can add to that.

### Steps taken together

An extension with versions of its own may have no release for some steps of the chain and a release for a later one. A release candidate cut after the extension's last release is one such step. The extension at its old release names the old Prisma versions, so the project cannot install those steps with it. The `prisma` command-line tool is the same: for some steps no `prisma` version fits, and a `prisma` command must run on the toolchain of the packages installed at that time. Take those steps, and the later step, together, using the per-step flow's own parts:

- Before the bump, read every grouped step's guide and do the steps each one's order section puts before the upgrade or before the install, in the chain's order, with the release installed now. If one of them needs a release in between installed, stop and tell the user: those steps cannot be taken together.
- Do the bump once, to the later step's versions: the first later step for which every extension has a release and a `prisma` version fits.
- Install once.
- Read and apply the upgrade instructions of every step from the first of them to that later step, in the chain's order, with no install in between.
- Validate once, after the last of them, then commit. Name every step the commit covers in its message.

The `prisma` commands that the earlier steps' instructions run, such as `prisma contract emit`, `prisma db sign` and `prisma migration plan`, run on the installed toolchain, which is the later step's. So where an earlier step's guide says what such a command must or must not change, read that against the later step: the command writes the later step's format. If validation fails, report every step taken together, and the change ids whose files the failure names, because the failure can come from any of them.

A step's own guide can also tell you to install a later release in place of its own `<to>`, as the `8.0.0-rc.25` to `8.0.0-rc.26` app guide does in step 2 of its "Order of the steps"; the guide gives its reason. The pre-flight can read this in the newest guides before installing anything, and take the steps together from the start, so that the bump happens once. If you find it after installing `<to>`, do as the guide says at the point in its order where it says it: bump again, to the newest release up to the user's target that every extension and a `prisma` version fit, choose `prisma` for that release, and install. Then read this step's guide again, from the skill of the newest published release as [Step 0](#step-0--read-the-newest-releases-skill) describes (fetch it again if a later release has been published since), and continue from the same point in its order. The steps from this one to that release are taken together: apply this guide and each later step's guide in order, and validate and commit once, as above. If no later release fits, or the user's target is this step itself, take the step alone and tell the user; when the project later reaches the step that fixes the fault, that step's guide says how to repair what the fault left.

## Per-step flow

For each `(from, to)` step in the chain:

Before the bump, read the step's guide, `<skill>/upgrading/app/upgrades/<from>-to-<to>/instructions.md`. If its section that orders the steps, such as `Order of the steps`, has steps to do before you upgrade or before the install, do them first, with the release the project is on now. Then start at 1.

1. **Bump the app's Prisma packages.** Change these entries in the project's `package.json`, under both `dependencies` and `devDependencies`:
   - the database package, such as `@prisma/orm-postgres`;
   - the platform packages that the database package lists as peer dependencies;
   - every extension or library integration that is [released with the ORM](#pre-flight--extension-compatibility) at this step, such as `@prisma/orm-extension-pgvector`, `@prisma/orm-postgres-contrib` and `@prisma/orm-better-auth`.

   Each of these is published at every release and lists the other Prisma packages at that release, so one that is left behind disagrees with the rest. A package whose name starts with `@prisma/orm-` but that has versions of its own at this step is not in this list. It moves as an extension published by someone else, below.

   **What to write, on the `8.0.0` release candidates.** Rewrite every entry to the exact `<to>` version, with no caret and no tilde. All entries move to the same version.

   **What to write, from release 8.0.** The entries no longer share one version. Each moves to its own package's first version in the `<to>` release. From release 8.1 on, that is the plain `X.Y.0` for a GA package and `X.Y.0-<level>.0` for one below GA. At release 8.0 it is `8.0.1` and `8.0.1-ea.0`. `pnpm view <name> versions --json` lists a package's versions. Which range goes in front depends on the database package, as [Versions and support](https://github.com/prisma/orm/blob/main/docs/oss/versioning.md#what-an-application-writes) describes:
   - beside a GA database package, a GA entry gets a caret and an entry below GA gets a tilde;
   - beside a database package below GA, every entry gets a tilde.

   **Write a caret only when `<to>` is the newest published release of every package this step writes,** which `pnpm view <name> versions --json` shows for each: the database package, each platform package the application lists, and each extension or library integration released with the ORM at this step. The packages of a release are not all published at the same moment, so a platform package can have a later release before the database package does. A caret accepts later releases, so at any other step the install would take a release later than `<to>`, whose instructions have not been applied. That is every step before the last one, and the last one too when the user's target is older than the newest release. At such a step write a tilde in place of the caret: a tilde stays within `<to>` and still takes its fixes. If the upgrade ends on a release that is not the newest, say in the final report that those entries have a tilde where [Versions and support](https://github.com/prisma/orm/blob/main/docs/oss/versioning.md#what-an-application-writes) gives a caret.

   **A peer dependency the project does not list.** If the database package at `<to>` lists an `@prisma/orm-*` peer dependency that the project's `package.json` does not have, add it, written as that package's entry for `<to>` would be. The application lists every one of them, so that it has one copy of each. A monorepo whose applications are on different Prisma releases can still get two copies under npm workspaces and under Bun's hoisted linker; keep such applications on one release, or use pnpm, Yarn or Bun's isolated linker.

   **Extensions published by someone else,** and Prisma packages with versions of their own. Set each one to the release the pre-flight noted for this step: the one whose every entry the pre-flight reads accepts that package's version at the step. On the `8.0.0` release candidates, write it exactly. From release 8.0, write it as [Versions and support](https://github.com/prisma/orm/blob/main/docs/oss/versioning.md#what-an-application-writes) gives for its level, by the same rules as the entries above: a caret on a GA version beside a GA database package, a tilde otherwise, such as `~8.0.1-ea.0` for a version below GA, and a tilde in place of the caret where the rule above allows no caret. If that range also accepts a later release of the package that the pre-flight did not note, because that release does not accept the step, write the noted release exactly instead: the install takes the newest release a range accepts. If an extension has no such release and the pre-flight did not take this step together with a later one, halt before this step's install. The project stays at the last step that worked, and the user gets the pre-flight's message for that extension and step.

   **The `prisma` command-line tool.** Move `prisma` too, or add it as a development dependency if the project does not list it, at a version chosen as [Choosing the `prisma` version](#choosing-the-prisma-version) describes. `prisma` runs the ORM commands from its own copy of the toolchain, and that copy must be the application's, so the application's `@prisma/orm-toolchain` and `@prisma/orm-framework` must resolve to the versions `prisma` depends on. The pre-flight has already found the version for this step. A step no `prisma` version fits is taken together with a later one, or is past where the chain stops. What to write depends on the step, and on whether the application uses Prisma Composer, which it does when its `package.json` lists `@prisma/composer` or another package whose name starts with `@prisma/composer-`:
   - **In an application that uses Composer, on every step,** move Composer too, to the version the chosen `prisma` depends on (`pnpm view prisma@<version> dependencies` lists it). [Choosing the `prisma` version](#choosing-the-prisma-version) prefers a `prisma` that depends on the Composer version the project lists, so Composer usually stays where it is. When it has to move to a newer Composer, say so in the final report, naming both Composer versions, and point the user to Composer's release notes (https://github.com/prisma/composer/releases) for each version crossed, since a Composer change can need changes to the project's Composer config. Write every Prisma line exactly, at the version this step installs, with no caret or tilde: the Composer packages, the database package, every platform package, every extension (such as `@prisma/orm-extension-pgvector`) and `prisma`. Such an application lists them exactly while Composer is at `0.x`, because each `prisma` carries one Composer version and one ORM release.
   - **In any other application, on every step but the last,** write `prisma` exactly, with no caret or tilde, and the project's `@prisma/orm-toolchain` and `@prisma/orm-framework` lines exactly at the versions that `prisma` depends on, in place of the caret or tilde the rules above give them. The install then cannot take a `prisma` or a toolchain from a later release, whose instructions have not been applied.
   - **In any other application, on the last step:**
     - Write `@prisma/orm-toolchain` and `@prisma/orm-framework` by the rules above, like the other platform packages, and `prisma` with the same kind of range as those two entries: exactly on the `8.0.0` release candidates, a caret where they have a caret, and a tilde where they have a tilde. An extension's tilde does not count. A tilde reaches the right `prisma` because, from release 8.0, `prisma`'s major and minor are the ORM's.
     - Then the update that later moves the Prisma packages to a new release moves `prisma` too, to a version that carries it. An exact `prisma` line would stay on the old release, and every ORM command would stop with `CLI.SECOND_PACKAGE_COPY`.
     - If the range on `prisma` would also accept a published `prisma` version that carries another release, or the range on `@prisma/orm-toolchain` or `@prisma/orm-framework` would accept a version other than the one the chosen `prisma` depends on, write all three exactly instead: `prisma` at the chosen version, and the toolchain and framework at the versions it depends on. The install takes the newest version a range accepts, and an exact line beside a ranged one would split on the next update.
     - If you wrote those three lines exactly, say so in the final report, and say that the next move to a new release has to go through this upgrade flow, because an ordinary update does not move them.

   **Commands that name a version.** A CI workflow, a script or a Dockerfile may run `prisma` by version, such as `npx prisma@8.0.0-rc.45 db migrate`. That is a copy apart from the project's, and stops with `CLI.SECOND_PACKAGE_COPY`. Change it to the project's own `prisma`, run after an install.

   The skill itself ships inside the Prisma packages, so bumping them is what updates the project's copy, which you sync when the chain is done. There is no separate skill package to bump.

2. **Install.** Run `pnpm install` (or the project's lockfile-managing command). The project's code is now broken against the new types — the upgrade instructions for `<from> → <to>` exist to fix it.

3. **Read the upgrade instructions.** Load `<skill>/upgrading/app/upgrades/<from>-to-<to>/instructions.md`, from the newest release's skill ([Step 0](#step-0--read-the-newest-releases-skill)). Parse the YAML frontmatter and pay particular attention to its `changes[]` array.

4. **Apply each change.** When the guide's body has a section that orders the steps, such as `Order of the steps`, apply the changes in that order: it says which script runs before which, and when to sign the databases and when to plan and apply a migration. Where an entry's prose says to sign or migrate, do it at the step that section names. Otherwise take the entries in the order of `changes[]`. For each entry in `changes[]`:
   - If the entry has a `detection` block (glob + content predicate), run it; skip the change if no files match. No `detection` → apply unconditionally. Run the glob over the project's own files: skip `node_modules`, and build output such as `dist`, `build`, `.next` or `out` (whatever directories the project's build writes). A match there is generated code, which the next build rewrites; editing it changes nothing. Migration snapshots under `migrations/snapshots/` are committed files, not build output, so keep them.
   - How a `detection` block runs: `glob` selects files relative to the project root. Each `matches` entry, once read from the YAML, is a JavaScript regular expression, built as `new RegExp(pattern)` with no flags and tested against the whole content of one file at a time; some older guides call these entries `regex`, which means the same. Each `contains` entry is a plain substring. A file is a hit when any entry matches it, or, when the block sets `anyMatch: false`, only when every entry matches it; `anyMatch: true` changes nothing. Patterns may span lines, and some look at the whole file (for example, to skip a file that declares something elsewhere in it), so a line-by-line search such as `grep` or `rg` without `-U` is not the same test and can report files the pattern excludes. Do not use `rg --pcre2` either: some patterns have a lookbehind of unbounded length, such as `(?<!\b(?:import|export)\s+(?:type\s+)?\{[^}]*)`, which PCRE2 refuses with "length of lookbehind assertion is not limited". From a shell, run the detection with the skill's script, with any Node.js version Prisma 8 supports, from the project root. For example, for the `boolean-codec-type-takes-codec-types` change of the `8.0.0-rc.26` to `8.0.0-rc.27` guide:

     ```sh
     node <skill>/references/scripts/find-detection-hits.ts '**/*.{ts,tsx,mts,cts}' '(?<!\b(?:import|export)\s+(?:type\s+)?\{[^}]*)\bBooleanCodecType\b(?!\s*<)'
     ```

     After the script's path, give `--all` if the block sets `anyMatch: false`, then the change's `glob`, then each of its `matches` or `regex` entries; if it has `contains` entries, add `--contains` and then each of them. Pass each entry as it reads once decoded from the YAML: in a single-quoted YAML entry, `''` stands for one `'`; in a double-quoted one, `\\` stands for one `\` and `\"` for one `"`, so `"(['\"])x\\1"` decodes to `(['"])x\1`. Put each argument in single quotes, so that the shell does not expand the glob or change the pattern, and write each `'` inside one as `'\''`. So the YAML entry `'[''"]'` becomes the argument `'['\''"]'`. The script prints each file that is a hit, relative to the project root. It skips `node_modules` and `.git`, and does not follow symbolic links; a `**` does not enter a folder whose name starts with a dot, but a glob that names one, such as `.github/workflows/*.yml`, does. Leave out the hits in build output yourself.
   - If the entry names a `script:` (a relative path next to `instructions.md`), invoke it from the project root:
     - `*.ts` → the command the guide's prose gives, such as `node <script>` (every Node.js version Prisma 8 supports runs TypeScript directly); with no command in the prose, `pnpm exec tsx <skill>/upgrading/app/upgrades/<from>-to-<to>/<script>`
     - `*.sh` → `bash <skill>/upgrading/app/upgrades/<from>-to-<to>/<script>`
     - codemods → invoke per the script's own prose.

     No `script` → follow the prose body directly.

   Empty `changes[]` (placeholder shape for transitions with no user-side breaking changes) is a no-op — proceed to validation.

5. **Validate.** Run `pnpm typecheck && pnpm test` (or the project's equivalent — the `scripts` field of the project's `package.json` is the discovery surface). If anything is red, halt the chain. Do **not** auto-roll-back; surface the failure to the user with the failing change's `id` (from the frontmatter), the file paths the change operated on, and the inferred remediation.

6. **Commit.** One commit per step containing the `package.json` bump, lockfile churn, and any source rewrites:

   ```text
   chore: upgrade @prisma/orm-* to <to-version>
   ```

   (Or the project's own commit-message convention.) Never squash steps, except that [steps taken together](#steps-taken-together) are one commit, which names each of them. The user may squash on merge; the in-flight history must be per-step so a failed step is bisectable.

Then move on to the next step.

## Choosing the `prisma` version

The `prisma` command-line tool is published from another repository, [`prisma/prisma-cli`](https://github.com/prisma/prisma-cli). Each of its versions for Prisma 8 depends on one exact version of `@prisma/orm-toolchain`, and runs the ORM commands, such as `prisma contract emit`, from that copy, not from the copy the project lists. So the files those commands write and read come from the toolchain the `prisma` version brings. From `prisma@8.0.0-rc.36` on, each version also lists `@prisma/orm-framework` at the same exact version. Earlier versions do not list it, and get it through the toolchain. Some ORM release candidates, such as `8.0.0-rc.1`, `8.0.0-rc.6`, `8.0.0-rc.9` and `8.0.0-rc.15`, have no `prisma` version that carries them.

On the `8.0.0` release candidates its version numbers are its own, though they look like the ORM's: `prisma@8.0.0-rc.36` carries the ORM at `8.0.0-rc.25`. From release 8.0, its major and minor are the ORM's, and its patch counts its own releases, so several `prisma` versions can carry one release, each with another Composer. Never choose `prisma` by its number alone. Read its dependencies.

1. Run `pnpm view prisma dist-tags.latest`, then `pnpm view prisma@<that version> dependencies`.
2. That version fits the step when its `@prisma/orm-toolchain`, and its `@prisma/orm-framework` if it lists one, are:
   - on the `8.0.0` release candidates, exactly `<to>`, because file formats changed between release candidates;
   - from release 8.0, versions in the `<to>` release as [Version detection](#version-detection) defines it, with any patch number or level suffix. A `8.0.0-rc.N` version does not fit a step to release 8.0: `latest` may still carry a release candidate for some hours after release 8.0 is published. The tool is meant to stop an ORM command when the project's `@prisma/orm-toolchain` or `@prisma/orm-framework` is not the copy it would run itself, even at the same version ([ADR 329](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md#the-prisma-command-line-tool)). So after the step is installed, those packages must resolve to the versions this `prisma` depends on, and `prisma` must be installed in the project, so that the package manager installs one copy for both. A `prisma` installed globally has a copy of its own and is refused.
3. If `latest` does not fit, look through `pnpm view prisma versions --json` for the highest version that fits. In an application that uses Prisma Composer, prefer, among the versions that fit, the highest one that depends on the Composer version the project lists, even over `latest`; take one that carries a newer Composer only when none carries the listed one. Never take a version with `-dev.` in it, which is a development build, and never one whose dependencies name no `@prisma/orm-toolchain`, which is a Prisma 7 version.
4. In an application, write the version as the bump step's paragraph on `prisma` says: exactly on every step but the last, and on the last with the same kind of range as the `@prisma/orm-toolchain` and `@prisma/orm-framework` entries, so that an ordinary update later moves `prisma` with the Prisma packages, except in an application that uses Composer, where it stays exact. In an extension, write it exactly, with no caret or tilde.
5. After the step is installed, check that the project has one copy of each package: `pnpm why @prisma/orm-toolchain` and `pnpm why @prisma/orm-framework` should each show one version, the one this `prisma` depends on. If either shows two, stop and report which package in the project requires the other version. One version can still be installed twice, in two folders; from 8.0.0-rc.37, `prisma` compares the folders and stops with `CLI.SECOND_PACKAGE_COPY`, whose message names both, so follow that message if an ORM command stops with it. An older `prisma` fails later instead, with an error that names no versions, such as `CONTRACT.SOURCE_LOAD_FAILED`.
6. If no version fits a step, take it, and every step after it that no version fits either, together with the next step that a `prisma` version fits, as [Steps taken together](#steps-taken-together) describes. A `prisma` command must run on the toolchain of the packages installed at that time, so those steps cannot be installed one by one. If no `prisma` version fits any of the remaining steps, the run is taken together with the last step of the chain. The application flow then stops before installing that run, as step 5 of the pre-flight says, so the chain ends at the last step a `prisma` version fits. The extension flow instead installs it and uses the overrides stopgap that its bump step describes, because an extension author may need to prepare a release before `prisma` catches up. That is the one difference between the two flows.

## When the chain is done

Run `prisma skills sync`, so the project's copy of the skill matches the release now installed, and commit it if the project tracks it. Report back to the user: the number of steps applied, the SHAs of the commits you made, and any open follow-ups (e.g. tests that were already red before the upgrade and still are). If the chain stopped short of the user's target because no `prisma` version carries a later step, say so, and say which step to re-run from once one is published.

## Failure surfaces

When a step fails: surface a structured error with code `PN-UPGRADE-NNNN`, the failing change's `id`, the file paths touched (or the lockfile, or the validation command), and the inferred remediation. Do not retry automatically; do not auto-roll-back. The user can revert if they want a clean slate.

If the pre-flight finds that the first step is already blocked, do not bump anything; the project is left unchanged. A halt at a later step leaves the project at the last step that worked. Unless that step was the last of the chain, it was written in the form for an earlier step, with `prisma`, `@prisma/orm-toolchain` and `@prisma/orm-framework` exact. Say so in the report: an ordinary update does not move those lines, so the next move to a new release has to go through this upgrade flow.
