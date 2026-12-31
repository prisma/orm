---
type: Position
description: "A command's result in JSON must have only data: no sentences, no times that the command took, no mere repetition of what the user has typed, and no `ok` of its own."
---

# Scope

The `result` of every command. What the command did with an input is data, such as the statements that `db update` has applied, with their operations, or the place of the contract source that `orm init` has used. The text for people stands in the entries of `diagnostics`, in `error` and in `nextActions`

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
