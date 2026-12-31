---
type: Position
description: "CI must run `contract emit` again and fail if a committed file changes."
x-follows-from: [POS-10124, POS-17300]
---

# Scope

Every project, because somebody may have forgotten to emit or edited the files by hand. Only files that CI has checked in this way can be relied on. A pipeline does it on every pull request, for example with `prisma contract emit && git diff --exit-code`

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
* [Emitting the contract](../../../design/subjects/data-contract/emitting.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
