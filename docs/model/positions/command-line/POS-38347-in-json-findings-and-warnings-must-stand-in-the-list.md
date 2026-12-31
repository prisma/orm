---
type: Position
description: "In JSON, findings and warnings must stand in the list `diagnostics`, each with a code."
---

# Scope

Every command with `--json`. A command whose job is a check reports there what it has found, and other commands their warnings and notes, such as `migration status`. If a command fails, the single mistakes can stand there beside the `error`: those in the source for `contract emit`, and the differences for `db sign` if it leaves a contract space unsigned

# Presented in

* [Glossary](../../../design/glossary.md)
* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Errors](../../../design/subjects/errors.md)
* [Writing an error or a warning](../../../design/subjects/errors/writing-errors.md)
