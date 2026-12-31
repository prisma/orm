---
type: Position
description: "Only `orm init` may write a setting of the package manager, and only one that Prisma's own packages need."
x-follows-from: [POS-32544]
---

# Scope

Every command. It writes the setting before the installation, and never as an answer to a failure, and keeps every choice that the project has already made. So far, there is one setting, for esbuild with pnpm from version 11 on

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
