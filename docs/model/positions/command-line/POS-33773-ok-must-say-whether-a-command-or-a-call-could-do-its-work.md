---
type: Position
description: "`ok` must say whether a command or a call could do its work, and not whether it has found what one would like."
---

# Scope

The JSON document of every command, and the results of the control client. If a command whose job is a check has found a problem, `ok` is `true`. If `db sign` leaves a contract space unsigned, `ok` is `false`, because signing was its job

# Presented in

* [Glossary](../../../design/glossary.md)
* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Errors](../../../design/subjects/errors.md)
