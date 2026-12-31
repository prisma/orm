---
type: Position
description: "`--confirm` must count only if the command can't ask, or together with `--yes`."
x-follows-from: [POS-26728]
---

# Scope

Every command with a single thing at stake. Otherwise it asks all the same, so a script that is started from a terminal passes `--no-interactive` or `--yes` with it

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
