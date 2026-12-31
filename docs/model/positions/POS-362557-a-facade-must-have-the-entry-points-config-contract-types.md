---
type: Position
description: "A facade must have the entry points `/config`, `/contract-types`, `/migration` and `/runtime`."
x-follows-from: [POS-46241]
---

# Scope

Every facade: `/config` with `defineConfig` for every command, `/contract-types` for `contract emit`, `/migration` for `migration plan`, and `/runtime` for the client. `/init` is needed only for `prisma orm init` (POS-22634). No command requires `/contract-builder` and `/control`, but Prisma's facades have them

# Presented in

* [Adding a database](../../design/subjects/databases/adding-a-database.md)
