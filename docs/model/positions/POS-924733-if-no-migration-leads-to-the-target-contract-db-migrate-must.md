---
type: Position
description: "If no migration leads to the target contract, `db migrate` must stop, and its error must say how to plan the missing one."
x-follows-from: [POS-75084]
---

# Scope

Every target, with the code `MIGRATION.PATH_UNREACHABLE`. If the signature of the database names a contract that isn't in the migration graph, POS-10450 says what the error gives

# Presented in

* [Errors](../../design/subjects/errors.md)
