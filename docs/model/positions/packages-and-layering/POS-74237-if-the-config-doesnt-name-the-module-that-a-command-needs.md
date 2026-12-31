---
type: Position
description: "If the config doesn't name the module that a command needs for a generated file, the command must stop and write nothing."
x-follows-from: [POS-74674]
---

# Scope

Every command that writes `contract.d.ts`, also as a copy in the migrations folder, such as `db update`, or `migration.ts`. A command needs only the module for the files that it writes, and never works the name out

# Presented in

* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
