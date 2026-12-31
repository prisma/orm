---
type: Position
description: "A supplied list of capabilities must not change within a major version of Prisma ORM."
x-follows-from: [POS-652110]
---

# Scope

Every list for a version of a database, such as `postgres17`, and for a driver, such as `postgresDriver`. A new capability of a database can come in a minor release only together with a new list, such as the one for a newly supported version

# Presented in

* [Capabilities](../../../design/subjects/databases/capabilities.md)
