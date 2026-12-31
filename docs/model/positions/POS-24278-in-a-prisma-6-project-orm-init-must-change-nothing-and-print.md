---
type: Position
description: "In a Prisma 6 project, `orm init` must change nothing, and print how the two versions can be set up beside each other."
---

# Scope

A schema for a database that Prisma 7 didn't support, such as MongoDB. With `--target` and `--authoring`, the user can still ask for a new project there, and is warned that this breaks the commands of Prisma 6. `--yes` alone doesn't start one. A Prisma 6 project for a database that Prisma 7 supported is treated like one of Prisma 7 (POS-128091)

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
