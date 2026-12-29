---
type: ADR
title: "`init` writes the package manager settings its packages need"
description: "Before it installs, `prisma orm init` may write the package manager settings that its packages need, and says so. No other command does. Today it tells pnpm 11 and later to skip esbuild's build script. It never allows a script to run, and never replaces a choice of the project. If an install fails, `init` reports it and works around nothing."
x-belongs-to: "/design/subjects/command-line.md"
---

# ADR 352 — `init` writes the package manager settings its packages need

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Command line](../../design/subjects/command-line.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-12-22
**Amends:** [ADR 323 — Prisma 8 is not a package manager and does not second-guess one](ADR%20323%20-%20Prisma%208%20is%20not%20a%20package%20manager%20and%20does%20not%20second-guess%20one.md), for `prisma orm init` only.

---

`prisma orm init` sets up Prisma 8 in a project. Here the project uses pnpm 12. Before its first install, `init` adds two lines to the project's pnpm settings:

```yaml
# pnpm-workspace.yaml
allowBuilds:
  esbuild: false
```

`false` means that pnpm skips the script esbuild would run when it is installed, its **build script**. [esbuild](https://esbuild.github.io) is a bundler, a tool that packs code and the modules it imports into one file. It comes with the `prisma` package, and in a normal install it works without the script; [the exception](#consequences) is a project that installs without optional dependencies.

`init` lists the file among those it wrote, and says why:

```text
Set allowBuilds.esbuild to false in pnpm-workspace.yaml. pnpm 11 and later fail an install until each
package's build script (a script a package runs when it is installed) is allowed or skipped. The prisma
package brings esbuild, which works without its script; set the line to true if the project needs it to run.
```

Without those lines, the install of the `prisma` package fails, and so does every later `pnpm install` in the project. pnpm 11 and later stop an install that reaches a build script the project has neither allowed nor skipped. This record calls that the **build-script check**; pnpm's setting for it is `strictDepBuilds`.

`init` writes the lines under its `--skip-install` flag too. It installs nothing then, and the user's own install needs them.

## Decision

`prisma orm init` may write, before it installs, the package manager settings that the packages it installs need. No other ORM command changes a package manager's settings.

Today `init` writes one such setting, the one above. We can add another on the same terms: we have tested that the packages work with it, `init` reports it, and `init` never uses it to replace a choice the project made.

Four limits apply:

- **It says what it wrote.** The file is in the list of files written, and a note names the setting and how to change it.
- **It keeps every choice the project already made.** If the project already allows or skips esbuild's script, or has turned the build-script check off in that file, `init` changes nothing. A project with `esbuild: true` keeps `esbuild: true`.
- **For a build script, it records "skipped" and never "allowed".** It does so only for a package that Prisma brings and that we have tested without its script.
- **It acts before the install, never on a failure.** When an install fails, `init` reports the failure. It does not ignore it, run the install again with the build-script check off, or switch to another package manager. That part of ADR 323 holds for `init` as for everything else.

## Why

**Without the setting, a new user's first command fails.** It ends in an error about esbuild, a package they did not choose and may never have heard of, and running the install again fails the same way. They have to find the setting themselves before they have seen Prisma 8 work.

**`init` exists to leave a project that works.** It already writes the project's `package.json` lines, its `tsconfig.json` options and its git files, because the project needs them. A package manager setting that the installed packages need is the same kind of thing.

**Day-to-day commands are different.** A user who runs `prisma contract emit` or `prisma db migrate` has asked for something that has nothing to do with their package manager, and does not expect its settings to change. So the permission belongs to `init`, and does not extend to them.

**`init` makes this decision for the project's owner.** The build-script check asks the owner to decide, and writing "skipped" answers for them. That is acceptable here because the user asked `init` to set the project up, no code runs because of it, `init` reports it, and the owner can change the line.

**Skipping is safe to decide for the project, and allowing is not.** The check protects the project from code that runs during an install. Recording "skipped" lets no code run, so the protection stays. The risk is that a package does not work without its script, and for a package Prisma brings, that is something we can test. esbuild's program comes in a separate package for each platform, and we checked that esbuild transforms and bundles code with its script skipped. Allowing a script would let code run on the user's machine, and that decision stays with the project's owner.

**We chose to keep esbuild and write the setting, over replacing esbuild.** Two packages that `prisma` depends on use it. [Prisma Composer](https://github.com/prisma/composer), a framework for applications made of several services, bundles code with it when it deploys. The Compute SDK, the library that deploys to Prisma Compute, uses it to turn TypeScript and JSX into JavaScript, so that it can follow a service's imports. Other bundlers have no build script, so replacing esbuild in both would also make the install pass.

Composer once used a bundler that only warned about an import it could not find, and a deploy that reported success shipped a service that died when it started. esbuild stops on such an import by default, with no code of ours to maintain, and that is why we keep it. `esbuild-wasm`, the same bundler compiled to WebAssembly, also stops and has no build script, but it was about ten times slower in a small test. [The alternatives](#alternatives-considered) weigh both replacements.

## Consequences

- **`init` fails again if Prisma starts to bring another package with a build script,** under pnpm 11 and later. If the package works without its script, we test that and add it to what `init` writes. If it needs its script, we do not add it: we stop bringing it, or the project's owner allows the script.
- **The setting covers every use of esbuild in the workspace,** not only Prisma's, because pnpm applies `allowBuilds` to the whole workspace.
- **A project that installs without optional dependencies gets no esbuild program.** The program comes as an optional dependency, and esbuild's script is what would download it otherwise. Such a project sets the line to `true`.
- **The install can still fail on esbuild.** In three cases `init` changes nothing. It warns, and says what to add if the install stops:
  - The project decided only for some versions of esbuild, as in `esbuild@0.25.0: true`. `prisma` can bring another version. The warning names two lines: the version pnpm reports, or `esbuild: false`. The second overrides the project's `true`, so the choice is the owner's.
  - Another value in the file shares `allowBuilds` through a YAML anchor, as in `allowBuilds: &builds` with `other: *builds` further down. An edit would change both. The warning names `esbuild: false`.
  - pnpm does not give its version, because `pnpm --version` fails or prints none. `init` then does not know whether the setting is needed. The warning names `esbuild: false`.
- **Older versions of pnpm get no setting.** Below 11, pnpm by default only warns about a skipped script. A project on pnpm 10 that turned `strictDepBuilds` on fails as pnpm 11 does, and makes the decision itself. npm, Yarn and Bun need nothing.

No revisit-if condition is recorded.

## Alternatives considered

- **Leave the setting to the user,** as ADR 323 did for every command. The project's owner makes the decision, but the first command of every new project on pnpm 11 or later fails, over a package the user did not choose.
- **Allow the script.** The install succeeds and esbuild's script runs, but `init` would then be approving code to run on the user's machine.
- **Turn the build-script check off,** with `strictDepBuilds: false`. It would hide the same question for every other package in the project.
- **Replace esbuild with [Rolldown](https://rolldown.rs),** another bundler.
  - *For:* it has no build script. Composer already installs it, through [Alchemy](https://alchemy.run), the infrastructure library it deploys with. An install would be about 10 MB smaller once the Compute SDK dropped esbuild too. In a small test it did both packages' work at a similar speed.
  - *Against:*
    - By default it only warns about an import it cannot find. A few lines of code make it stop, but we would have to maintain them.
    - Composer used it before, through another tool, and moved to esbuild after the failed deploy described above.
    - Composer would be tied to the version of Rolldown that Alchemy uses.
    - Composer, the Compute SDK and `prisma` would each need a change and a release, to avoid two lines in a settings file.
- **Replace esbuild with `esbuild-wasm`.** It took about 1.2 seconds for a small bundle that esbuild finishes in about 0.1, and users of every package manager would pay for that.
- **Pass `--allow-build=!esbuild` on the install command.** pnpm 11 and 12 then record the same line, but `--skip-install` runs no install to pass it to.
- **Have pnpm write the setting,** with `pnpm config set --location=project`. On pnpm 11 this reindents the user's file and moves some of its comments.

The speeds above, and the trial of Rolldown, are from small tests we ran by hand.
