---
type: Position
description: "A command must never show a password or another secret."
---

# Scope

Every output of a command. The address of a database is shown without its password. Parameters appear as placeholders, and only `--trace` shows samples, from which secrets are removed

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Errors](../../../design/subjects/errors.md)
