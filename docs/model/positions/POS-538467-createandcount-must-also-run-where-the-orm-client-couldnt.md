---
type: Position
description: "`createAndCount` must also run where the ORM client couldn't read the created records back."
x-follows-from: [POS-67489]
---

# Scope

SQL databases, for example several users on MySQL or MariaDB whose ids the database generates, because this call returns only the number and reads nothing back

# Presented in

* [The ORM client](../../design/subjects/queries/orm-client.md)
