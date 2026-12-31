---
type: Position
description: "The ORM client must not combine calls that the user has written separately into one query."
x-serves: [PRI-318604]
---

# Scope

Every call of the ORM client, also if several start at the same moment, as with `findUnique` in Prisma 7

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
