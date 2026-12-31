---
type: Position
description: "An error must have the same fields whether a program has caught it or reads it in the JSON of a command."
---

# Scope

Every error with a code of Prisma ORM, with these differences in JSON: `summary` takes the place of `message` (POS-31691), `cause` is missing (POS-58640), `nextActions` and `severity` are always there (POS-55750, POS-33970), and `docsUrl` may be added (POS-85289)

# Presented in

* [Errors](../../design/subjects/errors.md)
* [The fields of an error](../../design/subjects/errors/fields.md)
