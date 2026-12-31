---
type: Position
description: "A deployed application isn't meant to contain the code for migrations, and the commands aren't meant to contain the code that runs an application's queries."
x-serves: [PRI-522734]
---

# Scope

Every application and every command. This is what the two planes are kept apart for (POS-81935). A deployed application still loads the toolchain today (POS-46190)

# Presented in

* [Packages and layering](../../../design/subjects/packages-and-layering.md)
