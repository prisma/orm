---
type: Position
description: "A finding and a warning in JSON must have the same fields as an error, so that a program reads them with the same code."
x-follows-from: [POS-691736]
---

# Scope

Every entry of `diagnostics`. It is only data that was never thrown, so it has no stack trace

# Presented in

* [Glossary](../../../design/glossary.md)
* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Errors](../../../design/subjects/errors.md)
* [The fields of an error](../../../design/subjects/errors/fields.md)
* [Writing an error or a warning](../../../design/subjects/errors/writing-errors.md)
