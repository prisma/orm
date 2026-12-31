---
type: Position
description: "If two contracts claim the same table, `migration check` must report it, and the commands that change or verify a database must refuse."
x-follows-from: [POS-95021]
---

# Scope

The contract spaces of the application and of extensions. This can happen if both use a common name. One of the two has to change its contract: if it is the application's, the team gives its table another name

# Presented in

* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
