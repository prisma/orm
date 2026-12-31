---
type: Position
description: "If the first installation fails, or `orm init` refuses to go on after it, the command must have written none of the project's files."
---

# Scope

Every run, except for a setting of the package manager. The command refuses, for example, if the package doesn't support `orm init`, doesn't offer the chosen language, or can't read the Prisma 7 schema that is to be kept. The package manager may have changed `package.json` and its lockfile. If the second installation or emitting fails, the files are there

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
