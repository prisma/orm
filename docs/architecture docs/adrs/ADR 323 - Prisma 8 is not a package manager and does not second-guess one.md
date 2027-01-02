---
type: ADR
title: "Prisma 8 is not a package manager and does not second-guess one"
description: "If the package manager says that an install failed, it failed. No command ignores the error, switches a check off, approves a build script or tries another package manager. Use the package manager's own command, such as `pnpm approve-builds`. Only `prisma orm init` may write package manager settings, before it installs. Our packages carry no dependency with a build script, except `prisma`."
x-belongs-to: "/design/subjects/command-line.md"
x-concerns:
  - "/design/subjects/declined-features.md"
---

# ADR 323 — Prisma 8 is not a package manager and does not second-guess one

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Command line](../../design/subjects/command-line.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-11-18
**Amended by:** [ADR 352 — `init` writes the package manager settings its packages need](ADR%20352%20-%20init%20writes%20the%20package%20manager%20settings%20its%20packages%20need.md), for what `prisma orm init` does before it installs.

---

`prisma orm init` sets up a project. One of its steps installs packages, and it does that by running the project's own package manager. Here the package manager is pnpm, the project already depends on a package called `some-native-module`, and the install fails:

```text
$ prisma orm init

✘ pnpm add @prisma/orm-postgres
ERR_PNPM_IGNORED_BUILDS  Ignored build scripts: some-native-module
help: Run "pnpm approve-builds" to pick which dependencies should be allowed to run scripts.

✘ [CLI.INIT_INSTALL_FAILED] Failed to install dependencies
  why: pnpm exited with code 1.
```

`init` stops there. It shows what pnpm said and says that the install failed. The user decides about the build script with `pnpm approve-builds`, runs the install again with the command that `init`'s next action, "Run the install yourself", gives, and then runs `prisma orm init` again, because the steps after the install have not run yet.

## Decision

Prisma 8 is not a package manager. It hands every install to the project's package manager and trusts it to do its job, including the safety checks it applies. When the package manager says an install failed, the install failed. No command changes that, `prisma orm init` included.

Prisma 8 also leaves the package manager's settings alone. `prisma orm init` is the one exception: its job is to set a project up so that it works, so before it installs it may write the settings that the packages it installs need. Today it writes one, which says that the build script of esbuild, a package Prisma brings, is skipped. [ADR 352](ADR%20352%20-%20init%20writes%20the%20package%20manager%20settings%20its%20packages%20need.md) gives the reasons and the limits. No other command does this, because a user who runs one has not asked for a change to their package manager.

| When the package manager reports a failure | Prisma 8 |
| --- | --- |
| Shows the package manager's output and reports the step as failed | does this |
| Names the command that failed, so the user can run it | does this |
| Reads the error text to decide that the failure does not matter, and carries on | never |
| Runs the install again with a flag or a setting that switches the failing check off | never |
| Answers the question the package manager put to the user, such as which build scripts to approve, and carries on | never |
| Runs the install again with a different package manager | never |

Use instead: the package manager's own command, such as `pnpm approve-builds` in the example.

## Why the failure in the example is real

The example looks like a failure that could be ignored, which is why it is the example.

Some packages run a script when they are installed, to compile a native module or to download a binary. pnpm calls it a **build script**. A build script runs arbitrary code on the user's machine, so pnpm refuses to run one until the project's owner has approved it. When it skips a build script, pnpm still puts the package's files on disk, and then exits with an error so that the skipped build script is not missed.

The files are there, so `init` could check that the package it asked for can be found, treat the install as done, and continue. That check proves less than it seems to:

- **It shows that the files were linked. It does not show that the package works.** A package whose build script compiles its native module is on disk and broken.
- **Prisma 8 cannot tell from the failure whether the package works without its build script or is broken without it.** That is a fact about the package. A rule that accepts the failure for the dependencies of today accepts it for whichever dependency is added next.
- **The check exists to put a decision in front of the project's owner.** If `init` continues, approves the build script, or switches the check off, the owner never makes that decision.

The same reasoning holds for any failure a package manager reports. Prisma 8 would have to know why the package manager failed, and whether that reason matters for this project, better than the package manager does. It does not, and it should not try to.

## Where the decision comes from

Will Madden, 2026-11-18: "We delegate to package managers at various times in a project's lifecycle. We have the guiding principle that we are not a package manager. We do not want to be." And: "If pnpm says its installation failed, we don't second-guess it, and we don't work around it."

Two statements the project already makes point the same way. The [vision](../../design/00-purpose/vision.md#values) says "Code must be explicit and unambiguous, never magical." The [project intent](../../design/purpose.md) asks for "No hidden extra round-trips, fallbacks or guesses."

## Consequences

- **Prisma 8 fixes its own packages.** When installing a package that this repository publishes trips a package manager's check, the fix is in that package. So these packages carry no dependency that has a build script. The `prisma` package, published from another repository, is the exception: it brings esbuild through two of its dependencies, and we chose to keep esbuild there, so `init` writes the setting instead ([ADR 352](ADR%20352%20-%20init%20writes%20the%20package%20manager%20settings%20its%20packages%20need.md)).
- **A defect in a package manager is fixed in the package manager.** Suppose a version of a package manager links a package to a folder it never creates. Prisma 8 reports that to the package manager's maintainers. Its docs, or the fix text of its own error, tell users of the affected versions how to repair the project. `init` does not change how it installs to avoid the defect.
- **Detecting which package manager a project uses is not second-guessing.** Prisma 8 still works out which package manager to run, and a user can still name one. What it does not do is change that choice after a failure.

No revisit-if condition is recorded.

## Alternatives considered

- **Treat skipped build scripts as a warning when the installed package can be found.** This is the check described above. It cannot tell a package that works without its build script from one that does not.
- **Run the install with the build-script check switched off, or write an approval into the project's workspace file.** Both take away the decision the check gives the project's owner. For esbuild, `init` does make that decision, but only to skip the build script ([ADR 352](ADR%20352%20-%20init%20writes%20the%20package%20manager%20settings%20its%20packages%20need.md)).
- **Retry a failed install with another package manager.** A different package manager resolves the dependency tree its own way and writes its own lockfile, so the project ends up installed by a tool it does not use. Choosing to retry also means reading the first package manager's error text to decide what went wrong.
