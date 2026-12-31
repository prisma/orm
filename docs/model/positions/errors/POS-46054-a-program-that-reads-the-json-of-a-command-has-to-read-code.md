---
type: Position
description: "A program that reads the JSON of a command has to read `code` directly, and not use `isStructuredError`."
x-follows-from: [POS-31691]
---

# Scope

Every error and finding in this JSON, because it has a `summary` and no `message`

# Presented in

* [The fields of an error](../../../design/subjects/errors/fields.md)
