---
type: Position
description: "An error must always have a code and a message, and other fields only if they have something to say."
---

# Scope

Every error with a code of Prisma ORM, inside a program. The other fields are `why`, `nextActions`, `where`, `meta`, `severity`, `cause` and `docsUrl`. In the JSON of a command, `nextActions` and `severity` are always there, too

# Presented in

* [Errors](../../../design/subjects/errors.md)
* [The fields of an error](../../../design/subjects/errors/fields.md)
