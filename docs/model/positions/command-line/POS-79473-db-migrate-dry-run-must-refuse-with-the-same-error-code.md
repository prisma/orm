---
type: Position
description: "`db migrate --dry-run` must refuse, with the same error code, whatever `db migrate` would refuse before it runs its first operation."
---

# Scope

Every target, with two exceptions. It doesn't check whether the server has the capabilities that the contract requires. And on a database whose Prisma tables are still where a release candidate kept them, it refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, which doesn't stop the run itself

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Errors](../../../design/subjects/errors.md)
