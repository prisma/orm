---
type: Position
description: "An exit code from `4` to `99` must mean that the command has done its work and has found a problem that it was to look for."
---

# Scope

Every command whose job is a check, such as `db verify` and `migration check`. `db sign`, which changes a database and checks it on the way, has no such code

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Errors](../../../design/subjects/errors.md)
