---
type: Position
description: "A command must look for the config only in the folder in which it is started, and not in the folders above it."
---

# Scope

Every command, unless `--config` or, without this flag, the environment variable `PRISMA_CONFIG` names another file. A `migration.ts` that is run with `node` is no command: without `--config`, it uses the nearest config above it if the migrations folder of this config holds the file, and otherwise the config in the folder in which it is started, if the same is true of that one. If neither holds it, it stops with an error

# Presented in

* [Command line](../../../design/subjects/command-line.md)
