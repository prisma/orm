---
type: Position
description: "The commands must take the names of the modules from which generated files import only from the config."
x-follows-from: [POS-37223]
---

# Scope

Every command that writes `contract.d.ts` or `migration.ts`. The `defineConfig` of a facade puts the names there. For extensions, each states its own module

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
