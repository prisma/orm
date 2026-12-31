---
type: Position
description: "If a policy that a database records can't be read because it isn't valid, the error or warning must say to ask the owner to correct it."
x-follows-from: [POS-98072]
---

# Scope

Every command that reads the policies, and `migrate` and `dbUpdate` of the control client. `migration status` only warns and goes on, and the others fail. The advice only asks for a valid record, suggests no other policy, and says not to delete the record, because the defaults would then apply

# Presented in

* [Errors](../../../design/subjects/errors.md)
