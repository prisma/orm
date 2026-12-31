---
type: Position
description: "With every update of an extension, the team has to run `contract emit` and commit what it writes, because a deploy knows only the copies in the repository."
x-follows-from: [POS-37017]
---

# Scope

Every extension with a contract of its own. `migration plan` writes the copies, too. Without them, the new package meets the old tables, and the deploy reports nothing. To hold an update back, the team keeps the old version of the package installed

# Presented in

* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
