---
type: Position
description: "A program must be able to recognize an error with a code of Prisma ORM by its code and message, without its class."
---

# Scope

`isStructuredError`, for example between the code for commands and the code for queries, in a project with two copies of a package, or after an error was sent over a network with its `message`. It checks only that there is a message and a code of the right form, so it also accepts an object like this that somebody else has built. It doesn't recognize the JSON of a command, which has a `summary` and no `message`: there, a program reads `code` directly

# Presented in

* [Errors](../../../design/subjects/errors.md)
* [The fields of an error](../../../design/subjects/errors/fields.md)
