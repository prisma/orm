---
type: Position
description: "`orm init` must write the lines in `package.json` for the facade, for all packages that the facade needs, and for `prisma`."
x-follows-from: [POS-13140]
---

# Scope

Every run that sets up a project, except with `--skip-install`, where the facade and the packages that it needs must be installed already. It leaves out `@prisma/cli-engine`. It keeps the lines that the project has already for the facade and the packages that the facade needs. The line for `prisma` gets the same kind of range as those for `@prisma/orm-toolchain` and `@prisma/orm-framework`. If these two differ in kind, or one is missing or is a `catalog:` or `workspace:` line, the command leaves the line for `prisma` as the package manager wrote it, and warns. Only a project that lists a package of Prisma Composer is different: there, the command makes every Prisma line exact, at the installed version, also those that the project has already and the one for `prisma`. Even there, it leaves a line as it is, and warns, if the line is for a package that the facade needs but at a version that doesn't fit, or if it can't read which version is installed. In a project that keeps its Prisma 7 schema, the same rules hold, and the command also moves the packages of Prisma 7

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
* [Prisma ORM's npm packages](../../design/subjects/packages-and-layering/npm-packages.md)
