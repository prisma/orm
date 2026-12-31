---
type: Position
description: "Only `db sign` and the commands that change the schema may sign a database."
x-serves: [PRI-272052]
---

# Scope

Every target. `db init`, `db update` and `db migrate` change the schema.

# Presented in

* [Principles](../../design/principles.md)
* [Glossary](../../design/glossary.md)
* [Data contract](../../design/subjects/data-contract.md)
* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
