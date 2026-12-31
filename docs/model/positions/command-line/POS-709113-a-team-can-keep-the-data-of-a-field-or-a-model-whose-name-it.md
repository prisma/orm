---
type: Position
description: "A team can keep the data of a field or a model whose name it has changed by answering `rename` or passing `--rename` with the old and the new name."
x-follows-from: [ASM-901778]
---

# Scope

`db update` and `migration plan`, as in `--rename User.nickname:User.handle`. If the contract no longer has a namespace, `--rename` with its name covers its models. On MySQL and MariaDB, both commands refuse it

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
