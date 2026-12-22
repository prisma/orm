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

It lists the file among those it wrote, and says why:

```text
Set allowBuilds.esbuild to false in pnpm-workspace.yaml. pnpm 11 and later fail an install until each
package's build script (a script a package runs when it is installed) is allowed or skipped. The prisma
package brings esbuild, which works without its script; set the line to true if the project needs it to run.
```

Without those lines, the install of the `prisma` package fails, and so does every later `pnpm install` in the project.

## Decision

`prisma orm init` may write, before it installs, the package manager settings that the packages it installs need. No other ORM command changes a package manager's settings.

Four limits apply:

- **It says what it wrote.** The file is in the list of files written, and a note names the setting and how to change it.
- **It keeps every choice the project already made.** If the project already allows or skips esbuild's script, or has turned pnpm's check off in that file, `init` changes nothing.
- **For a build script, it records "skipped" and never "allowed".** It does so only for a package that Prisma brings and that we have tested without its script. Today that is esbuild.
- **It acts before the install, never on a failure.** When an install fails, `init` reports the failure. It does not ignore it, run the install again with the check off, or switch to another package manager. That part of ADR 323 holds for `init` as for everything else.

## Why

**`init` exists to leave a project that works.** It already writes the project's `package.json` lines, its `tsconfig.json` options and its git files, because Prisma 8 does not work in the project without them. A package manager setting that the installed packages need is the same kind of thing. When `init` leaves it out, a new user's first command ends in an error about a package they have never heard of, and they have to find the setting themselves.

**Day-to-day commands are different.** A user who runs `prisma contract emit` or `prisma db migrate` has asked for something that has nothing to do with their package manager, and does not expect its settings to change. So the permission belongs to `init`, and does not extend to them.

**Skipping is safe to decide for the project, and allowing is not.** pnpm's check protects the project from code that runs during an install. Recording "skipped" lets no code run, so the protection stays. The risk is that a package does not work without its script, and for a package Prisma brings, that is something we can test. esbuild's program comes in a separate package for each platform, and we checked that esbuild transforms and bundles code with its script skipped. Allowing a script would let code run on the user's machine, and that decision stays with the project's owner.

**Keeping esbuild and writing the setting is better than replacing esbuild.** Two packages that `prisma` depends on, Prisma Composer and the Compute SDK, use esbuild to bundle code. Other bundlers have no build script, so replacing esbuild would also make the install pass. We chose to keep it, because Composer relies on how esbuild treats an import it cannot find: it stops with an error. [The alternatives](#alternatives-considered) say what each replacement would cost.

## Consequences

- **A package with a build script that Prisma starts to bring stops `init` again** under pnpm 11 and later, until we either drop it or test it without its script and add it here. A package that needs its script cannot be added. The fix is then in the package that brings it, or the project's owner allows the script.
- **The setting covers every use of esbuild in the workspace,** not only Prisma's, because pnpm applies `allowBuilds` to the whole workspace.
- **A project that installs without optional dependencies gets no esbuild program.** The program comes as an optional dependency, and esbuild's script is what would download it otherwise. Such a project sets the line to `true`.
- **`init` can still leave the install to fail.** Where the project decided only for some versions of esbuild, where the setting shares its value with another one in the file, or where pnpm does not give its version, `init` leaves the file alone and warns, naming the line to add.
- **Older versions of pnpm get no setting.** Below 11, pnpm only warns about a skipped script. npm, Yarn and Bun need nothing either.

No revisit-if condition is recorded.

## Alternatives considered

- **Leave the setting to the user,** as ADR 323 did for every command. The project's owner makes the decision, but the first command of every new project on pnpm 11 or later fails, over a package the user did not choose.
- **Allow the script.** The install succeeds and esbuild's script runs, but `init` would then be approving code to run on the user's machine.
- **Turn pnpm's check off,** with `strictDepBuilds: false`. It would hide the same question for every other package in the project.
- **Replace esbuild with Rolldown** in the packages that bring it. Rolldown has no build script, Composer already installs it through Alchemy, the tool it deploys with, and in a small test it did both packages' work at a similar speed. But by default it only warns about an import it cannot find, and carries on. Composer bundled with it before, and a deploy that reported success shipped a service that failed when it started. Composer would also be tied to the version of Rolldown that Alchemy uses, and would gain nothing else from the change.
- **Replace esbuild with `esbuild-wasm`,** the same bundler compiled to WebAssembly, which has no build script. It took about 1.2 seconds for a small bundle that esbuild finishes in about 0.1, and users of every package manager would pay for that.
- **Pass `--allow-build=!esbuild` on the install command.** pnpm 11 and 12 then record the same line. pnpm 9 refuses the option and pnpm 10 records an entry that does nothing, so `init` would have to know the version all the same, and `--skip-install` runs no install to pass it to.
- **Have pnpm write the setting,** with `pnpm config set --location=project`. On pnpm 11 this reindents the file and moves some of its comments, and it writes out in full a setting shared through a YAML anchor or alias. pnpm also does not say which file it wrote, so `init` would still have to work that out to report it.
