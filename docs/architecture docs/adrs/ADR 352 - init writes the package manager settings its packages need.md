# ADR 352 — `init` writes the package manager settings its packages need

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

`false` means that pnpm skips the script esbuild would run when it is installed, its **build script**. [esbuild](https://esbuild.github.io) is a bundler, a tool that packs code and the modules it imports into one file. It comes with the `prisma` package, and it works without the script.

`init` lists the file among those it wrote, and says why:

```text
Set allowBuilds.esbuild to false in pnpm-workspace.yaml. pnpm 11 and later fail an install until each
package's build script (a script a package runs when it is installed) is allowed or skipped. The prisma
package brings esbuild, which works without its script; set the line to true if the project needs it to run.
```

Without those lines, the install of the `prisma` package fails, and so does every later `pnpm install` in the project.

## Decision

`prisma orm init` may write, before it installs, the package manager settings that the packages it installs need. No other ORM command changes a package manager's settings.

Today that covers one setting, the one above. Another is added the same way: we test that the packages work with it, `init` reports it, and it never replaces a choice the project made.

Four limits apply:

- **It says what it wrote.** The file is in the list of files written, and a note names the setting and how to change it.
- **It keeps every choice the project already made.** If the project already allows or skips esbuild's script, or has turned pnpm's check off in that file, `init` changes nothing.
- **For a build script, it records "skipped" and never "allowed".** It does so only for a package that Prisma brings and that we have tested without its script.
- **It acts before the install, never on a failure.** When an install fails, `init` reports the failure. It does not ignore it, run the install again with the check off, or switch to another package manager. That part of ADR 323 holds for `init` as for everything else.

## Why

**Without the setting, a new user's first command fails.** It ends in an error about esbuild, a package they did not choose and may never have heard of, and running the install again fails the same way. They have to find the setting themselves before they have seen Prisma 8 work.

**`init` exists to leave a project that works.** It already writes the project's `package.json` lines, its `tsconfig.json` options and its git files, because the project needs them. A package manager setting that the installed packages need is the same kind of thing.

**Day-to-day commands are different.** A user who runs `prisma contract emit` or `prisma db migrate` has asked for something that has nothing to do with their package manager, and does not expect its settings to change. So the permission belongs to `init`, and does not extend to them.

**Skipping is safe to decide for the project, and allowing is not.** pnpm's check protects the project from code that runs during an install. Recording "skipped" lets no code run, so the protection stays. The risk is that a package does not work without its script, and for a package Prisma brings, that is something we can test. esbuild's program comes in a separate package for each platform, and we checked that esbuild transforms and bundles code with its script skipped. Allowing a script would let code run on the user's machine, and that decision stays with the project's owner.

**We chose to keep esbuild and write the setting, over replacing esbuild.** Two packages that `prisma` depends on use it. [Prisma Composer](https://github.com/prisma/composer), a framework for applications made of several services, bundles code with it when it deploys. The Compute SDK, the library that deploys to Prisma Compute, uses it to turn TypeScript and JSX into JavaScript, so that it can follow a service's imports. Other bundlers have no build script, so replacing esbuild in both would also make the install pass.

What decided it is how a bundler treats an import it cannot find. esbuild stops with an error. Composer once used a bundler that only warned, and a deploy that reported success shipped a service that died when it started. `esbuild-wasm`, the same bundler compiled to WebAssembly, also stops and has no build script, but it was about ten times slower in a small test. [The alternatives](#alternatives-considered) weigh both replacements.

## Consequences

- **A package with a build script that Prisma starts to bring stops `init` again** under pnpm 11 and later, until we either drop it or test it without its script and add it here. A package that needs its script cannot be added. The fix is then in the package that brings it, or the project's owner allows the script.
- **The setting covers every use of esbuild in the workspace,** not only Prisma's, because pnpm applies `allowBuilds` to the whole workspace.
- **A project that installs without optional dependencies gets no esbuild program.** The program comes as an optional dependency, and esbuild's script is what would download it otherwise. Such a project sets the line to `true`.
- **`init` can still leave the install to fail.** In three cases it changes nothing and warns, naming the line to add:
  - The project decided only for some versions of esbuild, as in `esbuild@0.25.0: true`. `prisma` can bring another version, and `esbuild: false` would override the project's `true`.
  - Another value in the file shares `allowBuilds` through a YAML anchor, as in `allowBuilds: &builds` with `other: *builds` further down. An edit would change both.
  - pnpm does not give its version, because `pnpm --version` fails or prints none. `init` then does not know whether the setting is needed.
- **Older versions of pnpm get no setting.** Below 11, pnpm by default only warns about a skipped script. A project on pnpm 10 that turned `strictDepBuilds` on fails as pnpm 11 does, and makes the decision itself. npm, Yarn and Bun need nothing.

No revisit-if condition is recorded.

## Alternatives considered

- **Leave the setting to the user,** as ADR 323 did for every command. The project's owner makes the decision, but the first command of every new project on pnpm 11 or later fails, over a package the user did not choose.
- **Allow the script.** The install succeeds and esbuild's script runs, but `init` would then be approving code to run on the user's machine.
- **Turn pnpm's check off,** with `strictDepBuilds: false`. It would hide the same question for every other package in the project.
- **Replace esbuild with [Rolldown](https://rolldown.rs),** another bundler.
  - *For:* it has no build script. Composer already installs it, through [Alchemy](https://alchemy.run), the infrastructure library it deploys with. An install would be about 10 MB smaller once the Compute SDK dropped esbuild too. In a small test it did both packages' work at a similar speed.
  - *Against:* by default it only warns about an import it cannot find. It can be told to stop, with a few lines of code, but esbuild stops without any code of ours to keep right. Composer used Rolldown before, through another tool, and moved to esbuild after the failed service described above. Composer would also be tied to the version of Rolldown that Alchemy uses. And three packages would have to be changed and released, to avoid two lines in a settings file.
- **Replace esbuild with `esbuild-wasm`.** It took about 1.2 seconds for a small bundle that esbuild finishes in about 0.1, and users of every package manager would pay for that.
- **Pass `--allow-build=!esbuild` on the install command.** pnpm 11 and 12 then record the same line, but `--skip-install` runs no install to pass it to.
- **Have pnpm write the setting,** with `pnpm config set --location=project`. On pnpm 11 this reindents the user's file and moves some of its comments.

The speeds above, and the trial of Rolldown, are from small tests we ran by hand.
