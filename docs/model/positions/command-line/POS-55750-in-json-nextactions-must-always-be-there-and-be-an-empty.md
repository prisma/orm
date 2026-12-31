---
type: Position
description: "In JSON, `nextActions` must always be there, and be an empty list if there is nothing to suggest."
x-follows-from: [POS-691736]
---

# Scope

The document of every command, and every error and finding in it. Inside a program, an error may have no `nextActions`

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [The fields of an error](../../../design/subjects/errors/fields.md)
