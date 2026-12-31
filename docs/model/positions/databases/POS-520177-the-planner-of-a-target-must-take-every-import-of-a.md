---
type: Position
description: "The planner of a target must take every import of a `migration.ts` from the module that the config names for it."
x-follows-from: [POS-37223, POS-74674]
---

# Scope

Every target. The planner gets the name from `migrations.module` in the config, which the `defineConfig` of the facade sets to its own `/migration`

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
