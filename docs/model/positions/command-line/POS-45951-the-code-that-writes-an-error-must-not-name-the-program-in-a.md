---
type: Position
description: "The code that writes an error must not name the program in a command that it suggests: the name must be filled in when the error is shown."
x-follows-from: [POS-15383]
---

# Scope

Every error and finding of the commands. The code writes `{bin}` in this place, and no reader ever sees it

# Presented in

* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Writing an error or a warning](../../../design/subjects/errors/writing-errors.md)
