---
type: Position
description: "A team should run `db migrate --dry-run` against the production database on each pull request with a migration, and neither merge nor deploy while it fails."
x-follows-from: [POS-79473]
x-serves: [PRI-245748]
---

# Scope

Every target, if the pipeline can reach production, and only for code that the team trusts (POS-17302). The one exception is the code `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, with which the deploy itself succeeds

# Presented in

* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
