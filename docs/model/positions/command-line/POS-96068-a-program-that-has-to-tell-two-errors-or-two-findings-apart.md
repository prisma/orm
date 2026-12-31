---
type: Position
description: "A program that has to tell two errors or two findings apart must compare their codes, and not the text or the exit code."
x-follows-from: [POS-43292, POS-88438]
---

# Scope

Every script, pipeline, agent and application that handles errors of Prisma ORM. If several failures share a code, a field in `meta`, such as `problem`, may tell them apart. For an error that a SQL database reports for a query, the application compares `sqlState` and the name of the constraint

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Errors](../../../design/subjects/errors.md)
* [The fields of an error](../../../design/subjects/errors/fields.md)
