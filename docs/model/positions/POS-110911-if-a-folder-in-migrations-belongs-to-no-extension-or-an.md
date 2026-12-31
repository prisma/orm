---
type: Position
description: "If a folder in `migrations/` belongs to no extension, or an extension with a contract space has no folder, the team has to run `contract emit` and commit the result."
x-follows-from: [POS-46023]
---

# Scope

Every project with an extension, on every target. The command removes only what it has written itself (POS-46023), so the team has to move any other folder out of `migrations/` by hand

# Presented in

* [Contract spaces](../../design/subjects/migrations/contract-spaces.md)
