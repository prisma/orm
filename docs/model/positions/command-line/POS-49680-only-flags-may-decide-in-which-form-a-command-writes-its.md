---
type: Position
description: "Only flags may decide in which form a command writes its result, and a pipe must not switch it to another one, such as JSON."
---

# Scope

Every command. The one exception is that the data lines are left out if both outputs go to the same terminal. Colors and progress indicators do depend on the terminal

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
