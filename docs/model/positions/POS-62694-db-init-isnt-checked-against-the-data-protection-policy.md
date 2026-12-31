---
type: Position
description: "`db init` isn't checked against the data protection policy, because it only adds to the schema."
x-follows-from: [POS-13400]
---

# Scope

Every target. If `accessWidening` ever covers creating a row-level security policy, `db init` must be checked, too

# Presented in

* [The change policy and the data protection policy](../../design/subjects/migrations/policies.md)
