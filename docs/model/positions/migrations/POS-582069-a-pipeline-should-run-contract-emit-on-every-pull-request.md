---
type: Position
description: "A pipeline should run `contract emit` on every pull request and fail if this changes a file, because somebody has then changed the models and not committed the new contract."
x-follows-from: [POS-10124]
---

# Scope

Every project. `prisma contract emit && git diff --exit-code` does this

# Presented in

* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
