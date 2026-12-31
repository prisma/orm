---
type: Position
description: "A team that wants to change a database only with migrations should record in the database itself that nothing else is allowed."
x-follows-from: [POS-86363, POS-96780]
---

# Scope

Every target, above all for production. The commands make no difference between databases by themselves, so without this record `db update` runs there, too

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
