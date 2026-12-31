---
type: Position
description: "If somebody has changed the schema by hand, the team has to put the change into the contract and plan a migration if it is to stay, and otherwise bring the schema back with `db update` or with a migration."
x-follows-from: [POS-49675, POS-86008, POS-124465]
---

# Scope

Every target. The migration skips what is there in this form already. `db update` brings a dropped column back, but not its data. In a database that allows only migrations, `db update` is refused, and a migration has to correct the schema

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
