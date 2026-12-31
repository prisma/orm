---
type: Position
description: "What a command was asked to look for and has found must be reported as a finding, a part of its result, and never as an error."
x-follows-from: [POS-434993]
---

# Scope

Every command whose job is a check, such as `db verify` and `migration check`. If the command couldn't do its work, for example because it can't reach the database, this is an error. `db sign` is no such command, although it checks the database first: if it leaves a contract space unsigned, it fails with an error

# Presented in

* [Glossary](../../../design/glossary.md)
* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Errors](../../../design/subjects/errors.md)
* [Writing an error or a warning](../../../design/subjects/errors/writing-errors.md)
