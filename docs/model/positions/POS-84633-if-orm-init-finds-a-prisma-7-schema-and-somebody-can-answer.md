---
type: Position
description: "If `orm init` finds a Prisma 7 schema and somebody can answer, it must ask whether to keep it as the contract source, and keep it only if the user agrees or passes `--from-prisma7-schema`."
---

# Scope

Schemas for a database that has a facade on Prisma's list. The command doesn't ask if `--from-prisma7-schema`, `--yes`, `--authoring` or `--schema-path` is passed, or if `--target` names another database than the schema or a facade that isn't on the list. Without `--from-prisma7-schema`, it goes on as for a new project if it doesn't ask or if the user declines, and stops with an error if a flag is then missing and it can't ask for it. If the facade turns out not to read such a schema, the command warns and sets up a new project after a "yes", and stops with an error after the flag. `--yes` never agrees to keep the schema, and doesn't cancel the flag

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
