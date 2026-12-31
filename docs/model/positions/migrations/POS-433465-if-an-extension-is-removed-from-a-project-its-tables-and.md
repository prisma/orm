---
type: Position
description: "If an extension is removed from a project, its tables and functions stay in the database until a later command or migration drops them."
x-follows-from: [POS-10944, POS-25785, POS-46023]
---

# Scope

Every target. `contract emit` and `db migrate` leave them. Once the models and queries of the application no longer use the extension, the next `db update` plans to drop the tables, but not what no contract can list, such as functions. It asks before the loss, unless the data protection policy of the database permits it without a question or forbids it. On PostgreSQL, it leaves tables in a schema that neither the present contract nor the one in the signature lists. If the snapshot of the extension's contract is missing, it refuses (POS-174436)

# Presented in

* [Extensions](../../../design/subjects/extensions.md)
* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
